import { CONFIG } from "./config.js";

let docClient = null;
let sdkCommands = null;
let activeMode = "local"; // "aws" or "local"

/**
 * Checks whether a real Cognito Identity Pool ID has been pasted into config.js
 */
function isAwsConfigured() {
  const id = CONFIG.AWS_COGNITO_IDENTITY_POOL_ID;
  return Boolean(id && !id.includes("YOUR_COGNITO") && id.includes(":"));
}

/**
 * Initializes AWS DynamoDB (via Cognito Guest Access) if configured,
 * otherwise stays in localStorage fallback mode.
 */
export async function initStorage() {
  if (!isAwsConfigured()) {
    activeMode = "local";
    return { mode: activeMode };
  }

  try {
    const [
      { DynamoDBClient },
      { DynamoDBDocumentClient, PutCommand, ScanCommand, BatchWriteCommand },
      { fromCognitoIdentityPool },
    ] = await Promise.all([
      import("https://esm.sh/@aws-sdk/client-dynamodb"),
      import("https://esm.sh/@aws-sdk/lib-dynamodb"),
      import("https://esm.sh/@aws-sdk/credential-providers"),
    ]);

    const client = new DynamoDBClient({
      region: CONFIG.AWS_REGION,
      credentials: fromCognitoIdentityPool({
        clientConfig: { region: CONFIG.AWS_REGION },
        identityPoolId: CONFIG.AWS_COGNITO_IDENTITY_POOL_ID,
      }),
    });

    docClient = DynamoDBDocumentClient.from(client);
    sdkCommands = { PutCommand, ScanCommand, BatchWriteCommand };
    activeMode = "aws";
  } catch (err) {
    console.warn("AWS SDK init failed, falling back to localStorage:", err);
    activeMode = "local";
  }

  return { mode: activeMode };
}

export function getStorageMode() {
  return activeMode;
}

/* ---------------- LOCAL STORAGE HELPERS ---------------- */

function readLocalHistory() {
  try {
    const raw = localStorage.getItem(CONFIG.LOCAL_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeLocalHistory(items) {
  localStorage.setItem(CONFIG.LOCAL_STORAGE_KEY, JSON.stringify(items));
}

/* ---------------- PUBLIC STORAGE API ---------------- */

/**
 * Fetches saved cities sorted by most recent search.
 */
export async function getSearchHistory() {
  if (activeMode === "aws" && docClient) {
    try {
      const response = await docClient.send(
        new sdkCommands.ScanCommand({
          TableName: CONFIG.DYNAMODB_TABLE_NAME,
        })
      );

      const items = response.Items || [];
      return items
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
        .slice(0, CONFIG.MAX_HISTORY_ITEMS);
    } catch (err) {
      console.error("DynamoDB Scan failed:", err);
      throw err;
    }
  }

  return readLocalHistory()
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, CONFIG.MAX_HISTORY_ITEMS);
}

/**
 * Saves or updates a searched city (deduplicated by city name).
 */
export async function saveCityToHistory(city, country = "") {
  const cleanCity = city.trim();
  const item = {
    city: cleanCity,
    country: country.toUpperCase(),
    timestamp: Date.now(),
  };

  if (activeMode === "aws" && docClient) {
    await docClient.send(
      new sdkCommands.PutCommand({
        TableName: CONFIG.DYNAMODB_TABLE_NAME,
        Item: item,
      })
    );
    return item;
  }

  // Local fallback: deduplicate case-insensitively and keep newest on top
  const existing = readLocalHistory().filter(
    (entry) => entry.city.toLowerCase() !== cleanCity.toLowerCase()
  );
  existing.unshift(item);
  writeLocalHistory(existing.slice(0, CONFIG.MAX_HISTORY_ITEMS));
  return item;
}

/**
 * Deletes all logged cities (uses DynamoDB BatchWriteCommand in AWS mode).
 */
export async function clearSearchHistory() {
  if (activeMode === "aws" && docClient) {
    const items = await getSearchHistory();
    if (items.length === 0) return;

    // DynamoDB BatchWrite supports up to 25 delete requests per call
    for (let i = 0; i < items.length; i += 25) {
      const chunk = items.slice(i, i + 25);
      await docClient.send(
        new sdkCommands.BatchWriteCommand({
          RequestItems: {
            [CONFIG.DYNAMODB_TABLE_NAME]: chunk.map((item) => ({
              DeleteRequest: { Key: { city: item.city } },
            })),
          },
        })
      );
    }
    return;
  }

  localStorage.removeItem(CONFIG.LOCAL_STORAGE_KEY);
}
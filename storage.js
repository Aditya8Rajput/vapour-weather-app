import { CONFIG } from "./config.js";

const PRIVATE_UID_KEY = "vapour_private_uid";

let storageMode = "local";
let docClient = null;
let ddbCommands = null;

function generatePrivateId() {
  if (window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return `uid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getPrivateUserId() {
  let uid = localStorage.getItem(PRIVATE_UID_KEY);
  if (!uid) {
    uid = generatePrivateId();
    localStorage.setItem(PRIVATE_UID_KEY, uid);
  }
  return uid;
}

export function getPrivateSessionTag() {
  return getPrivateUserId().slice(0, 6).toUpperCase();
}

export function getStorageMode() {
  return storageMode;
}

function getLocalKey() {
  return `${CONFIG.LOCAL_STORAGE_KEY}_${getPrivateUserId()}`;
}

function readLocalHistory() {
  try {
    const raw = localStorage.getItem(getLocalKey());
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalHistory(items) {
  localStorage.setItem(getLocalKey(), JSON.stringify(items));
}

export async function initStorage() {
  getPrivateUserId();

  if (!CONFIG.AWS_COGNITO_IDENTITY_POOL_ID || !CONFIG.AWS_REGION) {
    storageMode = "local";
    return { mode: storageMode };
  }

  try {
    const [
      { DynamoDBClient },
      { DynamoDBDocumentClient, ScanCommand, PutCommand, BatchWriteCommand },
      { fromCognitoIdentityPool },
    ] = await Promise.all([
      import("https://esm.sh/@aws-sdk/client-dynamodb@3.658.1"),
      import("https://esm.sh/@aws-sdk/lib-dynamodb@3.658.1"),
      import("https://esm.sh/@aws-sdk/credential-providers@3.658.1"),
    ]);

    const client = new DynamoDBClient({
      region: CONFIG.AWS_REGION,
      credentials: fromCognitoIdentityPool({
        clientConfig: { region: CONFIG.AWS_REGION },
        identityPoolId: CONFIG.AWS_COGNITO_IDENTITY_POOL_ID,
      }),
    });

    docClient = DynamoDBDocumentClient.from(client);
    ddbCommands = { ScanCommand, PutCommand, BatchWriteCommand };

    // Probe connection using only this user's private filter
    await docClient.send(
      new ScanCommand({
        TableName: CONFIG.DYNAMODB_TABLE_NAME,
        FilterExpression: "userId = :uid",
        ExpressionAttributeValues: { ":uid": getPrivateUserId() },
        Limit: 1,
      })
    );

    storageMode = "aws";
  } catch (err) {
    console.warn("DynamoDB unavailable, falling back to private local cache:", err);
    storageMode = "local";
    docClient = null;
  }

  return { mode: storageMode };
}

export async function getSearchHistory() {
  const uid = getPrivateUserId();

  if (storageMode === "aws" && docClient && ddbCommands) {
    const { ScanCommand } = ddbCommands;
    const response = await docClient.send(
      new ScanCommand({
        TableName: CONFIG.DYNAMODB_TABLE_NAME,
        FilterExpression: "userId = :uid",
        ExpressionAttributeValues: { ":uid": uid },
      })
    );

    const items = (response.Items || [])
      .map((item) => ({
        city: item.displayCity || item.city,
        country: item.country || "",
        searchedAt: item.searchedAt || "",
      }))
      .sort((a, b) => b.searchedAt.localeCompare(a.searchedAt))
      .slice(0, CONFIG.MAX_HISTORY_ITEMS);

    return items;
  }

  return readLocalHistory()
    .sort((a, b) => (b.searchedAt || "").localeCompare(a.searchedAt || ""))
    .slice(0, CONFIG.MAX_HISTORY_ITEMS);
}

export async function saveCityToHistory(city, country = "") {
  const cleanCity = city.trim();
  const uid = getPrivateUserId();
  const searchedAt = new Date().toISOString();

  if (storageMode === "aws" && docClient && ddbCommands) {
    const { PutCommand } = ddbCommands;
    const scopedKey = `${uid}#${cleanCity.toLowerCase()}`;

    await docClient.send(
      new PutCommand({
        TableName: CONFIG.DYNAMODB_TABLE_NAME,
        Item: {
          city: scopedKey,
          displayCity: cleanCity,
          country,
          userId: uid,
          searchedAt,
        },
      })
    );
    return;
  }

  const filtered = readLocalHistory().filter(
    (entry) => entry.city.toLowerCase() !== cleanCity.toLowerCase()
  );
  filtered.unshift({ city: cleanCity, country, searchedAt });
  writeLocalHistory(filtered.slice(0, CONFIG.MAX_HISTORY_ITEMS));
}

export async function clearSearchHistory() {
  const uid = getPrivateUserId();

  if (storageMode === "aws" && docClient && ddbCommands) {
    const { ScanCommand, BatchWriteCommand } = ddbCommands;
    const scanRes = await docClient.send(
      new ScanCommand({
        TableName: CONFIG.DYNAMODB_TABLE_NAME,
        FilterExpression: "userId = :uid",
        ExpressionAttributeValues: { ":uid": uid },
        ProjectionExpression: "city",
      })
    );

    const keys = (scanRes.Items || []).map((item) => item.city);
    if (!keys.length) return;

    // Delete strictly this user's records in DynamoDB-compliant chunks of 25
    for (let i = 0; i < keys.length; i += 25) {
      const chunk = keys.slice(i, i + 25).map((pk) => ({
        DeleteRequest: { Key: { city: pk } },
      }));

      await docClient.send(
        new BatchWriteCommand({
          RequestItems: {
            [CONFIG.DYNAMODB_TABLE_NAME]: chunk,
          },
        })
      );
    }
    return;
  }

  localStorage.removeItem(getLocalKey());
}
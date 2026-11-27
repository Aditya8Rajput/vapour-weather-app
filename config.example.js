export const CONFIG = {
  // OpenWeatherMap API
  OPENWEATHER_API_KEY: "YOUR_OPENWEATHERMAP_API_KEY",
  OPENWEATHER_BASE_URL: "https://api.openweathermap.org/data/2.5/weather",

  // AWS Free Tier Configuration
  AWS_REGION: "ap-southeast-2",
  AWS_COGNITO_IDENTITY_POOL_ID: "YOUR_COGNITO_IDENTITY_POOL_ID",
  DYNAMODB_TABLE_NAME: "VapourSearchHistory",

  // UI Settings
  MAX_HISTORY_ITEMS: 8,
  LOCAL_STORAGE_KEY: "vapour_search_history",
};
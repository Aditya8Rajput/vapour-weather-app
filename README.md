# VAPOUR — Cloud Weather Telemetry

Serverless real-time weather dashboard built with Vanilla HTML5, CSS3, ES6 Modules, Leaflet.js, and AWS Free Tier services.

**Live Demo:** https://vapour-weather-aditya-2026.s3.ap-southeast-2.amazonaws.com/index.html

## Architecture & Stack
- **Frontend:** Vanilla HTML5, CSS3 (Dark Glassmorphism HUD & SVG gauges), JavaScript (ES6 modules)
- **Map Engine:** Leaflet.js + OpenStreetMap with animated `flyTo` global camera lock
- **Weather API:** OpenWeatherMap Current Weather API
- **Cloud Backend:** Amazon Cognito (Guest Identity Pool) + IAM + Amazon DynamoDB (`VapourSearchHistory`) with automatic `localStorage` fallback
- **Hosting:** Amazon S3

## Local Setup
1. Copy `config.example.js` to `config.js` and add your OpenWeatherMap API key and AWS Cognito Identity Pool ID.
2. Run a local server:
   ```bash
   python -m http.server 5500
import { CONFIG } from "./config.js";
import {
  initStorage,
  getStorageMode,
  getSearchHistory,
  saveCityToHistory,
  clearSearchHistory,
} from "./storage.js";

/* ==========================================================
   DOM ELEMENTS
   ========================================================== */
const dom = {
  dbStatusPill: document.getElementById("db-status-pill"),
  dbStatusText: document.getElementById("db-status-text"),
  regionLabel: document.getElementById("region-label"),
  storageBadge: document.getElementById("storage-badge"),

  searchForm: document.getElementById("search-form"),
  cityInput: document.getElementById("city-input"),
  searchBtn: document.getElementById("search-btn"),

  statePlaceholder: document.getElementById("state-placeholder"),
  stateLoading: document.getElementById("state-loading"),
  stateWeather: document.getElementById("state-weather"),

  cityTitle: document.getElementById("city-title"),
  conditionBadge: document.getElementById("condition-badge"),
  tempValue: document.getElementById("temp-value"),
  feelsLike: document.getElementById("feels-like"),
  coordsLabel: document.getElementById("coords-label"),
  liveClock: document.getElementById("live-clock"),
  weatherIcon: document.getElementById("weather-icon"),

  humidityVal: document.getElementById("humidity-val"),
  windVal: document.getElementById("wind-val"),
  visibilityVal: document.getElementById("visibility-val"),
  pressureVal: document.getElementById("pressure-val"),

  gaugeHumidity: document.getElementById("gauge-humidity"),
  gaugeWind: document.getElementById("gauge-wind"),
  gaugeVisibility: document.getElementById("gauge-visibility"),
  gaugePressure: document.getElementById("gauge-pressure"),

  historyList: document.getElementById("history-list"),
  historyEmpty: document.getElementById("history-empty"),
  clearHistoryBtn: document.getElementById("clear-history-btn"),
  toastContainer: document.getElementById("toast-container"),
};

const GAUGE_ARC_LENGTH = 95;
let worldMap = null;
let targetMarker = null;

/* ==========================================================
   WORLD MAP ENGINE (ZOOM OUT -> PAN -> ZOOM IN)
   ========================================================== */

function initWorldMap() {
  if (!window.L) return;

  worldMap = L.map("world-map", {
    center: [20, 15],
    zoom: 2.5,
    minZoom: 2,
    maxZoom: 16,
    zoomControl: false,
    attributionControl: false,
    worldCopyJump: true,
  });

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    className: "cyber-map-tiles",
  }).addTo(worldMap);
}

function flyToCity(lat, lon, labelText) {
  if (!worldMap || typeof lat !== "number" || typeof lon !== "number") return;

  // Offset latitude slightly south so the target beacon sits cleanly in view
  const cameraLat = lat - 0.035;

  // Parabolic camera flight: zooms out across the globe, pans, and zooms in
  worldMap.flyTo([cameraLat, lon], 10, {
    animate: true,
    duration: 2.8,
    easeLinearity: 0.22,
  });

  const beaconIcon = L.divIcon({
    className: "",
    html: `
      <div class="map-beacon">
        <div class="map-beacon-ring"></div>
        <div class="map-beacon-core"></div>
      </div>
    `,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });

  if (!targetMarker) {
    targetMarker = L.marker([lat, lon], { icon: beaconIcon }).addTo(worldMap);
  } else {
    targetMarker.setLatLng([lat, lon]);
  }

  targetMarker
    .unbindTooltip()
    .bindTooltip(labelText, {
      permanent: true,
      direction: "top",
      offset: [0, -14],
      className: "hud-map-label",
    })
    .openTooltip();
}

/* ==========================================================
   UI HELPERS (TOASTS, STATES, GAUGES, CLOCK)
   ========================================================== */

function showToast(message, type = "info") {
  const toast = document.createElement("div");
  toast.className = `toast ${type === "error" ? "toast-error" : type === "success" ? "toast-success" : ""}`;
  toast.textContent = message;
  dom.toastContainer.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateX(20px)";
    toast.style.transition = "opacity 0.25s ease, transform 0.25s ease";
    setTimeout(() => toast.remove(), 260);
  }, 3500);
}

function setPanelState(state) {
  dom.statePlaceholder.classList.toggle("hidden", state !== "placeholder");
  dom.stateLoading.classList.toggle("hidden", state !== "loading");
  dom.stateWeather.classList.toggle("hidden", state !== "weather");
}

function setGauge(pathEl, value, min, max) {
  const clamped = Math.max(min, Math.min(max, value));
  const ratio = (clamped - min) / (max - min);
  const offset = GAUGE_ARC_LENGTH - ratio * GAUGE_ARC_LENGTH;
  pathEl.style.strokeDashoffset = offset.toFixed(1);
}

function startLiveClock() {
  const updateClock = () => {
    const now = new Date();
    const formatted = now.toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    dom.liveClock.textContent = `${formatted} IST`;
  };
  updateClock();
  setInterval(updateClock, 1000);
}

function updateCloudBadges(mode) {
  dom.regionLabel.textContent = CONFIG.AWS_REGION.toUpperCase();

  if (mode === "aws") {
    dom.dbStatusPill.classList.remove("pill-standby");
    dom.dbStatusPill.classList.add("pill-online");
    dom.dbStatusText.textContent = "AWS DYNAMODB: ONLINE";
    dom.storageBadge.textContent = "AWS DYNAMODB SYNC";
    dom.storageBadge.classList.add("is-cloud");
  } else {
    dom.dbStatusPill.classList.remove("pill-online");
    dom.dbStatusPill.classList.add("pill-standby");
    dom.dbStatusText.textContent = "AWS DYNAMODB: STANDBY";
    dom.storageBadge.textContent = "LOCAL CACHE";
    dom.storageBadge.classList.remove("is-cloud");
  }
}

/* ==========================================================
   WEATHER API & RENDERING
   ========================================================== */

async function fetchWeatherData(city) {
  const url = new URL(CONFIG.OPENWEATHER_BASE_URL);
  url.searchParams.set("q", city.trim());
  url.searchParams.set("units", "metric");
  url.searchParams.set("appid", CONFIG.OPENWEATHER_API_KEY);

  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(`City "${city}" not found. Check the spelling and try again.`);
    }
    if (response.status === 401) {
      throw new Error("Invalid or newly created API key (401). Wait 10-15 mins for activation.");
    }
    if (response.status === 429) {
      throw new Error("OpenWeatherMap rate limit reached. Try again shortly.");
    }
    throw new Error(data.message || `Weather API error (${response.status})`);
  }

  return data;
}

function renderWeather(data) {
  const city = data.name;
  const country = data.sys?.country || "";
  const lat = data.coord?.lat;
  const lon = data.coord?.lon;
  const temp = Math.round(data.main.temp);
  const feelsLike = Math.round(data.main.feels_like);
  const humidity = data.main.humidity;
  const windSpeed = Number(data.wind.speed).toFixed(1);
  const visibilityKm = ((data.visibility ?? 10000) / 1000).toFixed(1);
  const pressure = data.main.pressure;
  const condition = data.weather?.[0]?.description || "Unknown";
  const iconCode = data.weather?.[0]?.icon || "01d";

  const fullTitle = country ? `${city}, ${country}` : city;
  dom.cityTitle.textContent = fullTitle;
  dom.conditionBadge.textContent = condition.toUpperCase();
  dom.tempValue.textContent = `${temp}°C`;
  dom.feelsLike.textContent = `${feelsLike}°C`;

  if (typeof lat === "number" && typeof lon === "number") {
    dom.coordsLabel.textContent = `LAT ${lat.toFixed(2)}° • LON ${lon.toFixed(2)}°`;
    flyToCity(lat, lon, `${fullTitle.toUpperCase()} • ${temp}°C`);
  }

  dom.weatherIcon.src = `https://openweathermap.org/img/wn/${iconCode}@2x.png`;
  dom.weatherIcon.alt = condition;

  dom.humidityVal.textContent = `${humidity}%`;
  dom.windVal.textContent = `${windSpeed} m/s`;
  dom.visibilityVal.textContent = `${visibilityKm} km`;
  dom.pressureVal.textContent = `${pressure} hPa`;

  setPanelState("weather");

  requestAnimationFrame(() => {
    setGauge(dom.gaugeHumidity, humidity, 0, 100);
    setGauge(dom.gaugeWind, Number(windSpeed), 0, 25);
    setGauge(dom.gaugeVisibility, Number(visibilityKm), 0, 10);
    setGauge(dom.gaugePressure, pressure, 950, 1050);
  });
}

/* ==========================================================
   SEARCH HISTORY UI
   ========================================================== */

async function refreshHistoryUI() {
  try {
    const items = await getSearchHistory();
    dom.historyList.innerHTML = "";

    if (!items.length) {
      dom.historyEmpty.classList.remove("hidden");
      return;
    }

    dom.historyEmpty.classList.add("hidden");

    items.forEach(({ city, country }) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "history-chip";
      btn.innerHTML = `
        <span>${city}</span>
        <span class="chip-tag">${country || "LIVE"}</span>
      `;

      btn.addEventListener("click", () => {
        dom.cityInput.value = city;
        handleCitySearch(city);
      });

      li.appendChild(btn);
      dom.historyList.appendChild(li);
    });
  } catch (err) {
    showToast("Could not load search history from cloud.", "error");
    console.error(err);
  }
}

/* ==========================================================
   MAIN SEARCH FLOW
   ========================================================== */

async function handleCitySearch(rawCity) {
  const city = rawCity.trim();
  if (!city) {
    showToast("Enter a city name first.", "error");
    return;
  }

  dom.searchBtn.disabled = true;
  setPanelState("loading");

  try {
    const data = await fetchWeatherData(city);
    renderWeather(data);

    try {
      await saveCityToHistory(data.name, data.sys?.country || "");
      await refreshHistoryUI();
    } catch (storageErr) {
      console.error("Failed to save search history:", storageErr);
      showToast("Weather loaded, but cloud history save failed.", "error");
    }
  } catch (err) {
    setPanelState("placeholder");
    showToast(err.message, "error");
  } finally {
    dom.searchBtn.disabled = false;
  }
}

/* ==========================================================
   EVENT LISTENERS & APP BOOTSTRAP
   ========================================================== */

dom.searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  handleCitySearch(dom.cityInput.value);
});

dom.clearHistoryBtn.addEventListener("click", async () => {
  try {
    await clearSearchHistory();
    await refreshHistoryUI();
    const label = getStorageMode() === "aws" ? "AWS DynamoDB" : "local cache";
    showToast(`Search history cleared from ${label}.`, "success");
  } catch (err) {
    console.error(err);
    showToast("Failed to clear search history.", "error");
  }
});

async function bootstrap() {
  initWorldMap();
  startLiveClock();
  const { mode } = await initStorage();
  updateCloudBadges(mode);
  await refreshHistoryUI();
}

bootstrap();
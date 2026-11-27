import { CONFIG } from "./config.js";
import {
  initStorage,
  getStorageMode,
  getPrivateSessionTag,
  getSearchHistory,
  saveCityToHistory,
  clearSearchHistory,
} from "./storage.js";

const dom = {
  dbStatusPill: document.getElementById("db-status-pill"),
  dbStatusText: document.getElementById("db-status-text"),
  regionLabel: document.getElementById("region-label"),
  mapPeekBtn: document.getElementById("map-peek-btn"),
  storageBadge: document.getElementById("storage-badge"),
  sessionIdLabel: document.getElementById("session-id-label"),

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

  aqiValue: document.getElementById("aqi-value"),
  aqiBadge: document.getElementById("aqi-badge"),
  aqiMarker: document.getElementById("aqi-marker"),
  aqiPm25: document.getElementById("aqi-pm25"),
  aqiPm10: document.getElementById("aqi-pm10"),
  aqiNo2: document.getElementById("aqi-no2"),
  aqiO3: document.getElementById("aqi-o3"),

  hourlySection: document.getElementById("hourly-section"),
  hourlyRangeLabel: document.getElementById("hourly-range-label"),
  hourlySparkline: document.getElementById("hourly-sparkline"),
  hourlyStrip: document.getElementById("hourly-strip"),

  historyList: document.getElementById("history-list"),
  historyEmpty: document.getElementById("history-empty"),
  clearHistoryBtn: document.getElementById("clear-history-btn"),
  toastContainer: document.getElementById("toast-container"),
};

const GAUGE_ARC_LENGTH = 95;
let worldMap = null;
let targetMarker = null;

/* ==========================================================
   WORLD MAP ENGINE (VIVID TILES + SMOOTH FLIGHT)
   ========================================================== */

function initWorldMap() {
  if (!window.L) return;

  worldMap = L.map("world-map", {
    center: [22, 78],
    zoom: 3,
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

  // Higher city-level zoom so streets & landmarks glow clearly behind the HUD
  worldMap.flyTo([lat - 0.02, lon], 11, {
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
    iconSize: [26, 26],
    iconAnchor: [13, 13],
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
   UI HELPERS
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
    const formatted = new Date().toLocaleTimeString("en-IN", {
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
  dom.sessionIdLabel.textContent = `ID: ${getPrivateSessionTag()}`;

  if (mode === "aws") {
    dom.dbStatusPill.classList.remove("pill-standby");
    dom.dbStatusPill.classList.add("pill-online");
    dom.dbStatusText.textContent = "AWS DYNAMODB: ONLINE";
    dom.storageBadge.textContent = "PRIVATE AWS SYNC";
    dom.storageBadge.classList.add("is-cloud");
  } else {
    dom.dbStatusPill.classList.remove("pill-online");
    dom.dbStatusPill.classList.add("pill-standby");
    dom.dbStatusText.textContent = "AWS DYNAMODB: STANDBY";
    dom.storageBadge.textContent = "PRIVATE LOCAL CACHE";
    dom.storageBadge.classList.remove("is-cloud");
  }
}

/* ==========================================================
   API FETCHING (OPENWEATHERMAP + 24-HR HOURLY + AQI)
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
      throw new Error("Invalid or inactive OpenWeatherMap API key (401).");
    }
    if (response.status === 429) {
      throw new Error("OpenWeatherMap rate limit reached. Try again shortly.");
    }
    throw new Error(data.message || `Weather API error (${response.status})`);
  }

  return data;
}

async function fetchHourlyAndAQI(lat, lon) {
  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m&hourly=temperature_2m,precipitation_probability,weather_code` +
    `&forecast_days=2&timezone=auto`;

  const aqiUrl =
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}` +
    `&current=us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone&timezone=auto`;

  const [forecastRes, aqiRes] = await Promise.allSettled([
    fetch(forecastUrl).then((r) => (r.ok ? r.json() : null)),
    fetch(aqiUrl).then((r) => (r.ok ? r.json() : null)),
  ]);

  return {
    forecast: forecastRes.status === "fulfilled" ? forecastRes.value : null,
    aqi: aqiRes.status === "fulfilled" ? aqiRes.value : null,
  };
}

/* ==========================================================
   RENDERING: CURRENT WEATHER, AQI & 24-HOUR TIMELINE
   ========================================================== */

function getAqiCategory(aqi) {
  if (aqi <= 50) return { label: "GOOD", cls: "aqi-good" };
  if (aqi <= 100) return { label: "MODERATE", cls: "aqi-moderate" };
  if (aqi <= 150) return { label: "SENSITIVE", cls: "aqi-sensitive" };
  if (aqi <= 200) return { label: "UNHEALTHY", cls: "aqi-unhealthy" };
  if (aqi <= 300) return { label: "VERY UNHEALTHY", cls: "aqi-very-unhealthy" };
  return { label: "HAZARDOUS", cls: "aqi-hazardous" };
}

function renderAQI(aqiData) {
  const current = aqiData?.current;
  if (!current || typeof current.us_aqi !== "number") {
    dom.aqiValue.textContent = "--";
    dom.aqiBadge.textContent = "UNAVAILABLE";
    dom.aqiBadge.className = "aqi-badge";
    dom.aqiMarker.style.left = "0%";
    dom.aqiPm25.textContent = "--";
    dom.aqiPm10.textContent = "--";
    dom.aqiNo2.textContent = "--";
    dom.aqiO3.textContent = "--";
    return;
  }

  const score = Math.round(current.us_aqi);
  const { label, cls } = getAqiCategory(score);

  dom.aqiValue.textContent = score;
  dom.aqiValue.className = `aqi-value ${cls}`;
  dom.aqiBadge.textContent = label;
  dom.aqiBadge.className = `aqi-badge ${cls}`;

  const markerPct = Math.max(2, Math.min(98, (score / 350) * 100));
  dom.aqiMarker.style.left = `${markerPct.toFixed(1)}%`;

  dom.aqiPm25.textContent = `${Math.round(current.pm2_5 ?? 0)} µg`;
  dom.aqiPm10.textContent = `${Math.round(current.pm10 ?? 0)} µg`;
  dom.aqiNo2.textContent = `${Math.round(current.nitrogen_dioxide ?? 0)} µg`;
  dom.aqiO3.textContent = `${Math.round(current.ozone ?? 0)} µg`;
}

function getWeatherGlyph(code, hour24) {
  const isNight = hour24 < 6 || hour24 >= 19;
  if (code === 0) return isNight ? "🌙" : "☀️";
  if (code <= 3) return isNight ? "☁️" : "⛅";
  if (code === 45 || code === 48) return "🌫️";
  if (code >= 51 && code <= 67) return "🌧️";
  if (code >= 71 && code <= 77) return "❄️";
  if (code >= 80 && code <= 82) return "🌦️";
  if (code >= 95) return "⛈️";
  return "🌤️";
}

function renderHourlySparkline(temps) {
  const width = 960;
  const height = 68;
  const padX = 16;
  const padY = 12;

  const minT = Math.min(...temps);
  const maxT = Math.max(...temps);
  const span = Math.max(maxT - minT, 1);

  const coords = temps.map((t, i) => {
    const x = padX + (i / (temps.length - 1)) * (width - padX * 2);
    const y = height - padY - ((t - minT) / span) * (height - padY * 2);
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });

  const linePoints = coords.map(([x, y]) => `${x},${y}`).join(" ");
  const areaPoints = `${coords[0][0]},${height} ${linePoints} ${coords[coords.length - 1][0]},${height}`;

  dom.hourlySparkline.innerHTML = `
    <defs>
      <linearGradient id="tempAreaGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#00f0ff" stop-opacity="0.38" />
        <stop offset="100%" stop-color="#00f0ff" stop-opacity="0.02" />
      </linearGradient>
    </defs>
    <polygon points="${areaPoints}" fill="url(#tempAreaGrad)" />
    <polyline
      points="${linePoints}"
      fill="none"
      stroke="#00f0ff"
      stroke-width="2.6"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    ${coords
      .map(
        ([x, y], i) =>
          `<circle cx="${x}" cy="${y}" r="${i === 0 ? 4.5 : 2.6}" fill="${i === 0 ? "#a855f7" : "#00f0ff"}" />`
      )
      .join("")}
  `;
}

function render24HourForecast(forecastData, cityLabel) {
  const hourly = forecastData?.hourly;
  if (!hourly?.time?.length || !hourly?.temperature_2m?.length) {
    dom.hourlySection.classList.add("hidden");
    return;
  }

  // Start exactly at the searched city's current local hour
  const currentPrefix = forecastData.current?.time?.slice(0, 13);
  let startIdx = currentPrefix
    ? hourly.time.findIndex((t) => t.startsWith(currentPrefix))
    : 0;
  if (startIdx < 0) startIdx = 0;

  const hours = [];
  for (let i = startIdx; i < Math.min(startIdx + 24, hourly.time.length); i++) {
    const iso = hourly.time[i];
    const hourNum = Number(iso.slice(11, 13));
    hours.push({
      label: i === startIdx ? "NOW" : `${String(hourNum).padStart(2, "0")}:00`,
      hourNum,
      temp: Math.round(hourly.temperature_2m[i]),
      rain: hourly.precipitation_probability?.[i] ?? 0,
      code: hourly.weather_code?.[i] ?? 0,
      isNow: i === startIdx,
    });
  }

  if (!hours.length) {
    dom.hourlySection.classList.add("hidden");
    return;
  }

  const temps = hours.map((h) => h.temp);
  const low = Math.min(...temps);
  const high = Math.max(...temps);
  const tz = forecastData.timezone_abbreviation || "LOCAL";

  dom.hourlyRangeLabel.textContent =
    `${cityLabel.toUpperCase()} (${tz}) • 24-HR RANGE: ${low}°C – ${high}°C`;

  renderHourlySparkline(temps);

  dom.hourlyStrip.innerHTML = hours
    .map(
      (h) => `
      <div class="hour-card ${h.isNow ? "is-now" : ""}">
        <span class="hour-time">${h.label}</span>
        <span class="hour-glyph">${getWeatherGlyph(h.code, h.hourNum)}</span>
        <span class="hour-temp">${h.temp}°C</span>
        <span class="hour-rain">💧 ${h.rain}%</span>
      </div>
    `
    )
    .join("");

  dom.hourlySection.classList.remove("hidden");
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

  return fullTitle;
}

/* ==========================================================
   PRIVATE SEARCH HISTORY UI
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
    showToast("Could not load your private search history.", "error");
    console.error(err);
  }
}

/* ==========================================================
   MAIN SEARCH FLOW & EVENT LISTENERS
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
    const fullTitle = renderWeather(data);

    // Fetch 24-hour hourly temperatures & AQI in parallel
    if (typeof data.coord?.lat === "number" && typeof data.coord?.lon === "number") {
      const { forecast, aqi } = await fetchHourlyAndAQI(data.coord.lat, data.coord.lon);
      renderAQI(aqi);
      render24HourForecast(forecast, fullTitle);
    }

    try {
      await saveCityToHistory(data.name, data.sys?.country || "");
      await refreshHistoryUI();
    } catch (storageErr) {
      console.error("Failed to save private history:", storageErr);
      showToast("Weather loaded, but cloud history save failed.", "error");
    }
  } catch (err) {
    setPanelState("placeholder");
    dom.hourlySection.classList.add("hidden");
    showToast(err.message, "error");
  } finally {
    dom.searchBtn.disabled = false;
  }
}

dom.searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  handleCitySearch(dom.cityInput.value);
});

dom.clearHistoryBtn.addEventListener("click", async () => {
  try {
    await clearSearchHistory();
    await refreshHistoryUI();
    const label = getStorageMode() === "aws" ? "your private DynamoDB history" : "your local cache";
    showToast(`Cleared ${label}.`, "success");
  } catch (err) {
    console.error(err);
    showToast("Failed to clear your history.", "error");
  }
});

dom.mapPeekBtn.addEventListener("click", () => {
  const active = document.body.classList.toggle("map-peek-mode");
  dom.mapPeekBtn.innerHTML = active ? "<span>SHOW HUD</span>" : "<span>MAP VIEW</span>";
});

async function bootstrap() {
  initWorldMap();
  startLiveClock();
  const { mode } = await initStorage();
  updateCloudBadges(mode);
  await refreshHistoryUI();
}

bootstrap();
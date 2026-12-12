
let map;
let currentPosition = null;
let destinationPosition = null;
let routeResults = [];
let selectedRouteIndex = 0;
let transportMode = "car";
let routeLines = [];
let currentDestinationName = "";

const locationText = document.getElementById("location");
const dustInfo = document.getElementById("dustInfo");
const weatherInfo = document.getElementById("weatherInfo");
const routeList = document.getElementById("routeList");
const guidance = document.getElementById("guidance");

function initializeMap() {
  map = L.map("map").setView([36.5, 127.8], 7);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(map);
}

initializeMap();

function speak(message) {
  if (!("speechSynthesis" in window)) {
    guidance.textContent = "이 브라우저는 음성 안내를 지원하지 않습니다.";
    return;
  }

  speechSynthesis.cancel();

  const speech = new SpeechSynthesisUtterance(message);
  speech.lang = "ko-KR";
  speech.rate = 1;

  speechSynthesis.speak(speech);
}

function getCurrentLocation() {
  if (!navigator.geolocation) {
    locationText.textContent = "이 브라우저는 위치 확인을 지원하지 않습니다.";
    return;
  }

  locationText.textContent = "현재 위치를 확인하고 있어요...";

  navigator.geolocation.getCurrentPosition(
    async (position) => {
      currentPosition = {
        lat: position.coords.latitude,
        lon: position.coords.longitude
      };

      locationText.textContent =
        `위도 ${currentPosition.lat.toFixed(5)}, 경도 ${currentPosition.lon.toFixed(5)}`;

      map.setView(
        [currentPosition.lat, currentPosition.lon],
        14
      );

      L.marker([
        currentPosition.lat,
        currentPosition.lon
      ]).addTo(map).bindPopup("현재 위치").openPopup();

      await loadWeather();
      await loadDust(currentPosition);
    },
    (error) => {
      locationText.textContent =
        "위치 확인에 실패했어요. 위치 권한을 허용해 주세요.";
    },
    {
      enableHighAccuracy: true,
      timeout: 15000
    }
  );
}

document.getElementById("gpsBtn").addEventListener(
  "click",
  getCurrentLocation
);

document.getElementById("walkBtn").addEventListener("click", () => {
  transportMode = "walk";
  document.getElementById("walkBtn").classList.add("active");
  document.getElementById("carBtn").classList.remove("active");
});

document.getElementById("carBtn").addEventListener("click", () => {
  transportMode = "car";
  document.getElementById("carBtn").classList.add("active");
  document.getElementById("walkBtn").classList.remove("active");
});

document.getElementById("carBtn").classList.add("active");

async function findDestination(name) {
  const url =
    "https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" +
    encodeURIComponent(name);

  const response = await fetch(url);
  if (!response.ok) throw new Error("목적지 검색 실패");

  const results = await response.json();

  if (!results.length) {
    throw new Error("목적지를 찾을 수 없습니다.");
  }

  return {
    lat: Number(results[0].lat),
    lon: Number(results[0].lon)
  };
}

async function getAirQuality(position) {
  const url =
    "https://air-quality-api.open-meteo.com/v1/air-quality" +
    `?latitude=${position.lat}` +
    `&longitude=${position.lon}` +
    "&current=pm2_5&timezone=auto";

  const response = await fetch(url);
  if (!response.ok) throw new Error("미세먼지 조회 실패");

  const data = await response.json();
  return data.current?.pm2_5 ?? null;
}

function dustGrade(value) {
  if (value === null) return "정보 없음";
  if (value <= 15) return "좋음";
  if (value <= 35) return "보통";
  if (value <= 75) return "나쁨";
  return "매우 나쁨";
}

async function loadDust(position) {
  try {
    const value = await getAirQuality(position);

    dustInfo.textContent = value === null
      ? "미세먼지 정보를 가져오지 못했어요."
      : `현재 위치 PM2.5: ${value.toFixed(1)} μg/m³ · ${dustGrade(value)} (모델 추정치)`;
  } catch (error) {
    dustInfo.textContent = "미세먼지 정보를 불러오지 못했어요.";
  }
}

async function loadWeather() {
  if (!currentPosition) return;

  try {
    const url =
      "https://api.open-meteo.com/v1/forecast" +
      `?latitude=${currentPosition.lat}` +
      `&longitude=${currentPosition.lon}` +
      "&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m" +
      "&timezone=auto";

    const response = await fetch(url);
    if (!response.ok) throw new Error("날씨 조회 실패");

    const data = await response.json();
    const current = data.current;

    weatherInfo.textContent =
      `기온 ${current.temperature_2m}°C · ` +
      `습도 ${current.relative_humidity_2m}% · ` +
      `풍속 ${current.wind_speed_10m}km/h`;
  } catch (error) {
    weatherInfo.textContent = "날씨 정보를 불러오지 못했어요.";
  }
}

async function getRoutes(start, end) {
  const base = transportMode === "walk"
    ? "https://routing.openstreetmap.de/routed-foot/route/v1/driving/"
    : "https://router.project-osrm.org/route/v1/driving/";

  const url =
    base +
    `${start.lon},${start.lat};${end.lon},${end.lat}` +
    "?overview=full&geometries=geojson&alternatives=true&steps=true";

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error("경로 서버에 연결할 수 없습니다.");
  }

  const data = await response.json();

  if (data.code !== "Ok" || !data.routes?.length) {
    throw new Error("경로를 찾을 수 없습니다.");
  }

  return data.routes.slice(0, 3);
}

async function estimateRouteDust(route) {
  const coordinates = route.geometry.coordinates;
  const sampleIndexes = [
    0,
    Math.floor((coordinates.length - 1) / 2),
    coordinates.length - 1
  ];

  const points = sampleIndexes.map((index) => ({
    lon: coordinates[index][0],
    lat: coordinates[index][1]
  }));

  const values = await Promise.all(
    points.map((point) =>
      getAirQuality(point).catch(() => null)
    )
  );

  const available = values.filter((value) => value !== null);

  if (!available.length) return null;

  return available.reduce((sum, value) => sum + value, 0)
    / available.length;
}

function clearRouteLines() {
  routeLines.forEach((line) => map.removeLayer(line));
  routeLines = [];
}

function showRoute(index) {
  selectedRouteIndex = index;

  clearRouteLines();

  routeResults.forEach((route, routeIndex) => {
    const coordinates = route.geometry.coordinates.map(
      (point) => [point[1], point[0]]
    );

    const line = L.polyline(coordinates, {
      color: routeIndex === index ? "#168b55" : "#9bb9a5",
      weight: routeIndex === index ? 7 : 4,
      opacity: routeIndex === index ? 0.95 : 0.55
    }).addTo(map);

    routeLines.push(line);
  });

  const selected = routeResults[index];
  const bounds = routeLines[index].getBounds();

  map.fitBounds(bounds, { padding: [30, 30] });

  const distance = (selected.distance / 1000).toFixed(1);
  const minutes = Math.round(selected.duration / 60);

  guidance.textContent =
    `선택한 경로 ${String.fromCharCode(65 + index)} · ` +
    `${distance}km · 약 ${minutes}분`;

  routeList.querySelectorAll(".route-card").forEach(
    (card, cardIndex) => {
      card.classList.toggle("selected", cardIndex === index);
    }
  );
}

async function displayRoutes(routes) {
  routeResults = routes.map((route) => ({
    ...route,
    dust: null
  }));

  routeList.innerHTML = "<p>경로별 미세먼지 정보를 확인하고 있어요...</p>";

  await Promise.all(
    routeResults.map(async (route) => {
      route.dust = await estimateRouteDust(route);
    })
  );

  routeList.innerHTML = "";

  routeResults.forEach((route, index) => {
    const distance = (route.distance / 1000).toFixed(1);
    const minutes = Math.round(route.duration / 60);
    const dustText = route.dust === null
      ? "정보 없음"
      : `${route.dust.toFixed(1)} μg/m³ · ${dustGrade(route.dust)}`;

    const card = document.createElement("div");
    card.className = "route-card";

    const title = document.createElement("h3");
    title.textContent = `경로 ${String.fromCharCode(65 + index)}`;

    const distanceText = document.createElement("p");
    distanceText.textContent = `거리: ${distance}km`;

    const timeText = document.createElement("p");
    timeText.textContent = `예상 시간: 약 ${minutes}분`;

    const dustTextElement = document.createElement("p");
    dustTextElement.textContent = `경로 미세먼지 추정: ${dustText}`;

    const button = document.createElement("button");
    button.textContent = "이 경로 선택";
    button.addEventListener("click", () => showRoute(index));

    card.append(
      title,
      distanceText,
      timeText,
      dustTextElement,
      button
    );

    routeList.appendChild(card);
  });

  showRoute(0);

  routeList.insertAdjacentHTML(
    "beforeend",
    "<p class='info'>미세먼지는 경로의 일부 지점 3곳을 이용한 모델 추정 평균입니다. 실제 도로 측정값이 아니며 가까운 경로는 같은 값이 나올 수 있어요.</p>"
  );
}

async function searchRoute() {
  if (!currentPosition) {
    alert("먼저 내 위치 확인을 눌러 주세요.");
    return;
  }

  const destinationName =
    document.getElementById("destination").value.trim();

  if (!destinationName) {
    alert("목적지를 입력해 주세요.");
    return;
  }

  currentDestinationName = destinationName;
  routeList.textContent = "목적지와 경로를 검색하고 있어요...";

  try {
    destinationPosition = await findDestination(destinationName);

    const routes = await getRoutes(
      currentPosition,
      destinationPosition
    );

    L.marker([
      destinationPosition.lat,
      destinationPosition.lon
    ]).addTo(map).bindPopup("목적지").openPopup();

    await displayRoutes(routes);

    await loadDust(destinationPosition);

    document.getElementById("disasterInfo").textContent =
      "재난 상황은 아래 공식 기관의 최신 정보를 확인해 주세요.";

  } catch (error) {
    routeList.textContent = error.message;
  }
}

document.getElementById("searchBtn").addEventListener(
  "click",
  searchRoute
);

document.getElementById("destination").addEventListener(
  "keydown",
  (event) => {
    if (event.key === "Enter") searchRoute();
  }
);

document.getElementById("voiceBtn").addEventListener("click", () => {
  if (!routeResults.length) {
    guidance.textContent = "먼저 목적지를 검색해 주세요.";
    return;
  }

  const route = routeResults[selectedRouteIndex];
  const distance = (route.distance / 1000).toFixed(1);
  const minutes = Math.round(route.duration / 60);

  speak(
    `${currentDestinationName}까지 선택한 경로입니다. ` +
    `총 거리 약 ${distance}킬로미터, 예상 시간 약 ${minutes}분입니다. ` +
    "실제 도로 상황과 안내 표지를 확인해 주세요."
  );
});

document.getElementById("stopVoiceBtn").addEventListener(
  "click",
  () => {
    if ("speechSynthesis" in window) {
      speechSynthesis.cancel();
    }

    guidance.textContent = "음성 안내를 중지했어요.";
  }
);

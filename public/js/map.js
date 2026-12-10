// The world map for "Hvor i verden?". MapLibre draws it; the map data comes from OpenFreeMap
// (free, no key). Every label is removed except the country names, which are shown in Danish.
const VERSION = "5.24.1";
const BASE = `https://unpkg.com/maplibre-gl@${VERSION}/dist/`;
const STYLE = "https://tiles.openfreemap.org/styles/positron";

let library;
function loadMapLibre() {
  library ??= new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = `${BASE}maplibre-gl.css`;
    document.head.append(css);
    const script = document.createElement("script");
    script.src = `${BASE}maplibre-gl.js`;
    script.onload = () => resolve(window.maplibregl);
    script.onerror = () => {
      library = null;
      reject(new Error("Kortet kunne ikke hentes. Tjek forbindelsen og genindlæs siden."));
    };
    document.head.append(script);
  });
  return library;
}

let style;
function countryNamesOnly() {
  style ??= fetch(STYLE)
    .then((r) => r.json())
    .then((s) => {
      s.layers = s.layers.filter((l) => l.type !== "symbol" || l.id.startsWith("label_country"));
      for (const l of s.layers) {
        if (l.id.startsWith("label_country")) {
          l.layout["text-field"] = ["coalesce", ["get", "name:da"], ["get", "name:latin"], ["get", "name"]];
        }
      }
      return s;
    })
    .catch((err) => {
      style = null;
      throw err;
    });
  return style;
}

// A flat, non-rotating world map in `container`.
export async function createMap(container, options = {}) {
  const [maplibregl, mapStyle] = await Promise.all([loadMapLibre(), countryNamesOnly()]);
  const map = new maplibregl.Map({
    container,
    style: mapStyle,
    center: [12, 30],
    zoom: 0.8,
    minZoom: 0,
    maxZoom: 16,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    attributionControl: { compact: true },
    ...options,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  // Keep the map credits folded into the little (i) button.
  map.once("load", () => container.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"));
  return { map, maplibregl };
}

// A round marker: a face, or a coloured dot.
export function pinElement({ image, color = "#e8b547", label = "", answer = false } = {}) {
  const el = document.createElement("div");
  el.className = `pin${answer ? " pin-answer" : ""}`;
  el.style.setProperty("--pin", color);
  el.innerHTML = `${image ? `<img src="${image}" alt="">` : ""}${label ? `<span class="pin-label">${label}</span>` : ""}`;
  return el;
}

// Lines from each guess to the answer, as one GeoJSON layer.
export function drawLines(map, id, lines) {
  const data = {
    type: "FeatureCollection",
    features: lines.map(({ from, to, color }) => ({
      type: "Feature",
      properties: { color },
      geometry: { type: "LineString", coordinates: [from, to] },
    })),
  };
  if (map.getSource(id)) return map.getSource(id).setData(data);
  map.addSource(id, { type: "geojson", data });
  map.addLayer({
    id,
    type: "line",
    source: id,
    paint: { "line-color": ["get", "color"], "line-width": 3, "line-dasharray": [2, 1.5] },
  });
}

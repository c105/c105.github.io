
import {
  PlyrLayout,
  VidstackPlayer
} from "https://cdn.vidstack.io/player";

const API = "https://iptv-org.github.io/api/";

const URLS = {
  channels: `${API}channels.json`,
  streams: `${API}streams.json`,
  logos: `${API}logos.json`,
  countries: `${API}countries.json`
};

const STORAGE = {
  theme: "dark",
  menu: "menuActive",
  lastPlayed: "lastPlayedSrc",
  country: "selectedCountry"
};

const el = {
  menu: document.getElementById("menu"),
  menuButton: document.getElementById("toggleMenuButton"),
  closeMenu: document.getElementById("closeMenuButton"),
  overlay: document.getElementById("sidebar-overlay"),
  theme: document.getElementById("darkModeToggle"),
  country: document.getElementById("country-selector"),
  search: document.getElementById("channel-search"),
  clearSearch: document.getElementById("clear-search"),
  list: document.getElementById("channel-list"),
  count: document.getElementById("channel-count"),
  loading: document.getElementById("loading-message"),
  empty: document.getElementById("empty-message"),
  player: document.getElementById("player"),
  title: document.getElementById("current-title"),
  description: document.getElementById("current-description"),
  logo: document.getElementById("current-logo"),
  defaultIcon: document.getElementById("default-channel-icon"),
  status: document.getElementById("statusMessage"),
  refresh: document.getElementById("refreshChannels")
};

let channels = [];
let streams = [];
let logos = [];
let countries = [];

let countryMap = new Map();
let logoMap = new Map();
let streamMap = new Map();

let currentChannels = [];
let currentCountry = "ALL";
let currentChannelId = null;
let currentPlayer = null;

/* --------------------------------------------------
   Storage
-------------------------------------------------- */

function getStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    console.warn("Storage error:", error);
  }
}

/* --------------------------------------------------
   Theme
-------------------------------------------------- */

function applyTheme(dark) {
  document.body.classList.toggle("dark", dark);

  const icon = el.theme?.querySelector("i");

  if (icon) {
    icon.className = dark
      ? "fas fa-sun"
      : "fas fa-moon";
  }

  setStorage(STORAGE.theme, String(dark));
}

el.theme?.addEventListener("click", () => {
  applyTheme(!document.body.classList.contains("dark"));
});

function initializeTheme() {
  applyTheme(getStorage(STORAGE.theme) === "true");
}

/* --------------------------------------------------
   Menu
-------------------------------------------------- */

function isMobile() {
  return window.matchMedia("(max-width: 768px)").matches;
}

function openMobileMenu() {
  el.menu.classList.add("drawer-open");
  el.overlay.classList.add("visible");
}

function closeMobileMenu() {
  el.menu.classList.remove("drawer-open");
  el.overlay.classList.remove("visible");
}

function toggleMenu() {
  if (isMobile()) {
    el.menu.classList.contains("drawer-open")
      ? closeMobileMenu()
      : openMobileMenu();
    return;
  }

  const collapsed = el.menu.classList.toggle("collapsed");
  setStorage(STORAGE.menu, String(collapsed));
}

el.menuButton?.addEventListener("click", toggleMenu);
el.closeMenu?.addEventListener("click", closeMobileMenu);
el.overlay?.addEventListener("click", closeMobileMenu);

function initializeMenu() {
  if (!isMobile()) {
    el.menu.classList.toggle(
      "collapsed",
      getStorage(STORAGE.menu) === "true"
    );
  }
}

window.addEventListener("resize", () => {
  if (!isMobile()) {
    closeMobileMenu();
    initializeMenu();
  }
});

/* --------------------------------------------------
   Status
-------------------------------------------------- */

function setStatus(message, state = "") {
  el.status.className = "stream-status";

  if (state) {
    el.status.classList.add(state);
  }

  const label = el.status.querySelector("span:last-child");

  if (label) {
    label.textContent = message;
  }
}

async function checkStreamStatus(url) {
  setStatus("Checking stream...");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(url, {
      method: "HEAD",
      signal: controller.signal
    });

    setStatus(
      response.ok ? "Online" : "Stream unavailable",
      response.ok ? "online" : "offline"
    );
  } catch {
    // CORS restrictions can prevent this check even
    // when the stream is playable in the video player.
    setStatus("Status unavailable");
  } finally {
    clearTimeout(timeout);
  }
}

/* --------------------------------------------------
   Metadata
-------------------------------------------------- */

function setMetaTags(name, description, image) {
  const tags = [
    ["name", "description", description],
    ["property", "og:title", `Watch ${name} Live`],
    ["property", "og:description", description],
    ["property", "og:url", "https://c105.github.io/"],
    ["property", "og:type", "website"]
  ];

  if (image) {
    tags.push(["property", "og:image", image]);
  }

  tags.forEach(([attribute, key, value]) => {
    let tag = document.querySelector(
      `meta[${attribute}="${key}"]`
    );

    if (!tag) {
      tag = document.createElement("meta");
      tag.setAttribute(attribute, key);
      document.head.appendChild(tag);
    }

    tag.setAttribute("content", value);
  });
}

/* --------------------------------------------------
   Load all IPTV data
-------------------------------------------------- */

async function fetchIPTVData(forceRefresh = false) {
  el.loading.hidden = false;
  el.empty.hidden = true;
  el.list.replaceChildren();

  try {
    const cache = forceRefresh ? "no-store" : "default";

    const responses = await Promise.all(
      Object.values(URLS).map(url =>
        fetch(url, { cache })
      )
    );

    if (responses.some(response => !response.ok)) {
      throw new Error("One or more IPTV API requests failed.");
    }

    const data = await Promise.all(
      responses.map(response => response.json())
    );

    channels = data[0];
    streams = data[1];
    logos = data[2];
    countries = data[3];

    buildIndexes();
    populateCountries();

    await fetchChannelsByCountry(currentCountry);

  } catch (error) {
    console.error("IPTV API error:", error);

    el.loading.hidden = true;
    el.empty.hidden = false;
    el.empty.querySelector("span").textContent =
      "Unable to load IPTV data. Please refresh.";
  }
}

/* --------------------------------------------------
   Create lookup maps
-------------------------------------------------- */

function buildIndexes() {
  countryMap = new Map();
  logoMap = new Map();
  streamMap = new Map();

  countries.forEach(country => {
    countryMap.set(country.code, country);
  });

  // Prefer logos marked as currently in use.
  logos
    .slice()
    .sort((a, b) => Number(b.in_use) - Number(a.in_use))
    .forEach(logo => {
      if (!logo.channel || !logo.url) return;

      if (!logoMap.has(logo.channel)) {
        logoMap.set(logo.channel, logo.url);
      }
    });

  streams.forEach(stream => {
    if (!stream.channel || !stream.url) return;

    if (!streamMap.has(stream.channel)) {
      streamMap.set(stream.channel, []);
    }

    streamMap.get(stream.channel).push(stream);
  });

  // Prefer streams without a geo-blocked label,
  // then sort by quality where possible.
  streamMap.forEach(list => {
    list.sort((a, b) => {
      const aBlocked = (a.labels || []).includes("Geo-blocked");
      const bBlocked = (b.labels || []).includes("Geo-blocked");

      if (aBlocked !== bBlocked) {
        return Number(aBlocked) - Number(bBlocked);
      }

      return qualityScore(b.quality) - qualityScore(a.quality);
    });
  });
}

function qualityScore(value) {
  if (!value) return 0;

  const match = String(value).match(/(\d{3,4})p/i);
  return match ? Number(match[1]) : 0;
}

/* --------------------------------------------------
   Populate country selector
-------------------------------------------------- */

function populateCountries() {
  const sortedCountries = countries
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));

  const fragment = document.createDocumentFragment();

  const allOption = document.createElement("option");
  allOption.value = "ALL";
  allOption.textContent = "🌐 All Countries";
  fragment.appendChild(allOption);

  sortedCountries.forEach(country => {
    const option = document.createElement("option");
    option.value = country.code;
    option.textContent =
      `${country.flag || "🌍"} ${country.name}`;

    fragment.appendChild(option);
  });

  el.country.replaceChildren(fragment);

  if (
    currentCountry !== "ALL" &&
    countryMap.has(currentCountry)
  ) {
    el.country.value = currentCountry;
  } else {
    currentCountry = "ALL";
    el.country.value = "ALL";
  }
}

/* --------------------------------------------------
   Country and channel filtering
-------------------------------------------------- */

async function fetchChannelsByCountry(countryCode) {
  currentCountry = countryCode || "ALL";
  setStorage(STORAGE.country, currentCountry);

  el.country.value = currentCountry;
  el.loading.hidden = false;
  el.empty.hidden = true;
  el.list.replaceChildren();

  currentChannels = channels
    .filter(channel => {
      if (!channel.id || !channel.country) return false;

      if ((channel.categories || []).includes("xxx")) return false;
      if (channel.is_nsfw) return false;
      if (channel.closed) return false;

      if (
        currentCountry !== "ALL" &&
        channel.country !== currentCountry
      ) {
        return false;
      }

      // Only show channels that have a playable stream.
      return streamMap.has(channel.id);
    })
    .map(channel => ({
      channel,
      streams: streamMap.get(channel.id) || [],
      logo: logoMap.get(channel.id) || channel.logo || ""
    }))
    .filter(item => item.streams.length > 0)
    .sort((a, b) => {
      const countryA = getCountryName(a.channel.country);
      const countryB = getCountryName(b.channel.country);

      const countryCompare = countryA.localeCompare(countryB);

      if (countryCompare !== 0) return countryCompare;

      return (a.channel.name || "").localeCompare(
        b.channel.name || ""
      );
    });

  el.loading.hidden = true;

  renderChannels();
}

/* --------------------------------------------------
   Country information
-------------------------------------------------- */

function getCountryName(code) {
  return countryMap.get(code)?.name || code || "Unknown";
}

function getCountryFlag(code) {
  return countryMap.get(code)?.flag || "🌍";
}

/* --------------------------------------------------
   Channel card
-------------------------------------------------- */

function createChannelCard(item) {
  const { channel, streams: channelStreams, logo } = item;
  const primaryStream = channelStreams[0];

  const li = document.createElement("li");
  li.className = "channel-item";
  li.dataset.channelId = channel.id;
  li.tabIndex = 0;
  li.setAttribute("role", "button");

  const thumbnail = document.createElement("div");
  thumbnail.className = "thumbnail-container";

  if (logo) {
    const image = document.createElement("img");

    image.className = "thumbnail";
    image.src = logo;
    image.alt = "";
    image.loading = "lazy";

    image.onerror = () => {
      image.remove();

      const fallback = document.createElement("i");
      fallback.className = "fas fa-tv thumbnail-fallback";
      thumbnail.appendChild(fallback);
    };

    thumbnail.appendChild(image);
  } else {
    const fallback = document.createElement("i");
    fallback.className = "fas fa-tv thumbnail-fallback";
    thumbnail.appendChild(fallback);
  }

  const text = document.createElement("div");
  text.className = "text-container";

  const name = document.createElement("span");
  name.className = "channel-name";
  name.textContent = channel.name || channel.id;

  const info = document.createElement("span");
  info.className = "channel-info";
  info.textContent = [
    channel.network || getCountryName(channel.country),
    primaryStream.quality
  ].filter(Boolean).join(" · ");

  const links = document.createElement("div");
  links.className = "channel-links";

  if (channel.website) {
    const website = document.createElement("a");
    website.href = channel.website;
    website.target = "_blank";
    website.rel = "noopener noreferrer";
    website.title = "Official channel website";
    website.innerHTML = '<i class="fas fa-globe"></i> Website';

    website.addEventListener("click", event => {
      event.stopPropagation();
    });

    links.appendChild(website);
  }

  const streamLink = document.createElement("a");
  streamLink.href = primaryStream.url;
  streamLink.target = "_blank";
  streamLink.rel = "noopener noreferrer";
  streamLink.title = "Open stream URL";
  streamLink.innerHTML = '<i class="fas fa-link"></i> Stream';

  streamLink.addEventListener("click", event => {
    event.stopPropagation();
  });

  links.appendChild(streamLink);

  text.append(name, info, links);

  const live = document.createElement("span");
  live.className = "channel-live";
  live.textContent = "LIVE";

  li.append(thumbnail, text, live);

  const selectChannel = () => {
    loadVideo(
      primaryStream.url,
      logo,
      channel.name,
      channel.id,
      primaryStream
    );

    closeMobileMenu();
  };

  li.addEventListener("click", selectChannel);

  li.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectChannel();
    }
  });

  return li;
}

/* --------------------------------------------------
   Render channel list
-------------------------------------------------- */

function renderChannels() {
  const search = el.search.value.trim().toLowerCase();

  const filtered = currentChannels.filter(({ channel }) => {
    const searchable = [
      channel.name,
      channel.id,
      channel.network,
      ...(channel.alt_names || []),
      ...(channel.categories || [])
    ].filter(Boolean).join(" ").toLowerCase();

    return searchable.includes(search);
  });

  const fragment = document.createDocumentFragment();

  let previousCountry = "";

  filtered.forEach(item => {
    const countryCode = item.channel.country;

    // Show country headings when browsing all countries.
    if (currentCountry === "ALL" && countryCode !== previousCountry) {
      const heading = document.createElement("li");
      heading.className = "country-group";

      heading.textContent =
        `${getCountryFlag(countryCode)} ${getCountryName(countryCode)}`;

      fragment.appendChild(heading);
      previousCountry = countryCode;
    }

    const card = createChannelCard(item);

    if (item.channel.id === currentChannelId) {
      card.classList.add("active");
    }

    fragment.appendChild(card);
  });

  el.list.replaceChildren(fragment);

  el.empty.hidden = filtered.length > 0;

  el.count.textContent = search
    ? `${filtered.length} matching channels`
    : `${filtered.length} channels available`;

  el.clearSearch.hidden = !search;
}

el.search?.addEventListener("input", renderChannels);

el.clearSearch?.addEventListener("click", () => {
  el.search.value = "";
  renderChannels();
  el.search.focus();
});

el.country?.addEventListener("change", event => {
  fetchChannelsByCountry(event.target.value);
});

/* --------------------------------------------------
   Load video
-------------------------------------------------- */

async function loadVideo(src, poster, title, channelId, streamInfo = {}) {
  if (!src) return;

  currentChannelId = channelId;

  el.title.textContent = title || "Live TV";
  el.description.textContent = [
    streamInfo.title,
    streamInfo.quality
  ].filter(Boolean).join(" · ") || "Live television stream";

  if (poster) {
    el.logo.src = poster;
    el.logo.hidden = false;
    el.defaultIcon.hidden = true;

    el.logo.onerror = () => {
      el.logo.hidden = true;
      el.defaultIcon.hidden = false;
    };
  } else {
    el.logo.hidden = true;
    el.defaultIcon.hidden = false;
  }

  document.title = `Watch ${title || "Live TV"} | c105`;

  setMetaTags(
    title || "Live TV",
    `Watch ${title || "Live TV"} live on c105.`,
    poster
  );

  setStorage(STORAGE.lastPlayed, JSON.stringify({
    src,
    poster: poster || "",
    title: title || "Live TV",
    channelId,
    streamInfo
  }));

  renderChannels();
  setStatus("Loading player...");

  try {
    if (currentPlayer?.destroy) {
      await currentPlayer.destroy();
    }

    currentPlayer = null;
    el.player.replaceChildren();

    currentPlayer = await VidstackPlayer.create({
      target: "#player",
      title: title || "Live TV",
      src,
      viewType: "video",
      playsInline: true,
      autoplay: false,
      poster: poster || undefined,
      fullscreen: {
        enabled: true,
        fallback: true
      },
      layout: new PlyrLayout({
        thumbnails: poster || undefined
      })
    });

    setStatus("Player ready");
    checkStreamStatus(src);

  } catch (error) {
    console.error("Player error:", error);
    setStatus("Playback unavailable", "offline");

    const placeholder = document.createElement("div");
    placeholder.className = "player-placeholder";

    const icon = document.createElement("i");
    icon.className = "fas fa-triangle-exclamation";

    const heading = document.createElement("h2");
    heading.textContent = "Playback unavailable";

    const message = document.createElement("p");
    message.textContent =
      "The stream may be offline or unsupported.";

    placeholder.append(icon, heading, message);
    el.player.replaceChildren(placeholder);
  }
}

/* --------------------------------------------------
   Restore last played channel
-------------------------------------------------- */

async function loadLastPlayedVideo() {
  const saved = getStorage(STORAGE.lastPlayed);

  if (!saved) return;

  try {
    const item = JSON.parse(saved);

    if (item?.src) {
      await loadVideo(
        item.src,
        item.poster,
        item.title,
        item.channelId,
        item.streamInfo || {}
      );
    }
  } catch (error) {
    console.warn("Unable to restore last channel:", error);
  }
}

/* --------------------------------------------------
   Refresh data
-------------------------------------------------- */

el.refresh?.addEventListener("click", async () => {
  const icon = el.refresh.querySelector("i");

  icon?.classList.add("fa-spin");
  el.refresh.disabled = true;

  await fetchIPTVData(true);

  icon?.classList.remove("fa-spin");
  el.refresh.disabled = false;
});

/* --------------------------------------------------
   Start application
-------------------------------------------------- */

async function initializeApp() {
  initializeTheme();
  initializeMenu();

  const savedCountry = getStorage(STORAGE.country);

  currentCountry = savedCountry || "ALL";

  await fetchIPTVData();

  await loadLastPlayedVideo();
}

initializeApp();

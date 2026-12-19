
/*
========================================================
 MOVIES LOUNGE BOT
 Cloudflare Workers + D1 + Telegram
========================================================

Required Worker Secrets:
- TELEGRAM_BOT_TOKEN
- TELEGRAM_WEBHOOK_SECRET
- ADMIN_SECRET

D1 binding:
- DB

Cron:
- 0 * * * *

========================================================
*/

// ======================================================
// 1. GENERAL HELPERS
// ======================================================

const APP_NAME = "Movies";

const CATEGORY_LABELS = {
  "west": { id: "Film Barat", en: "Western" },
  "west-film": { id: "Film Barat", en: "Western Movies" },
  "west-series": { id: "Serial Barat", en: "Western Series" },

  "anime": { id: "Anime", en: "Anime" },
  "anime-series": { id: "Anime Series", en: "Anime Series" },
  "anime-movie": { id: "Film Anime", en: "Anime Movies" },

  "chinese-drama": { id: "Drama China", en: "Chinese Drama" },
  "full-chinese-drama": {
    id: "Drama China Full-Length",
    en: "Full-Length Chinese Drama"
  },
  "chinese-short-drama": {
    id: "Drama China Short",
    en: "Short Chinese Drama"
  },

  "korea": { id: "Korea", en: "Korea" },
  "korea-drama": { id: "Drama Korea", en: "Korean Drama" },
  "korea-movie": { id: "Film Korea", en: "Korean Movies" },

  "japan": { id: "Jepang", en: "Japan" },
  "japan-drama": { id: "Drama Jepang", en: "Japanese Drama" },
  "japan-movie": { id: "Film Jepang", en: "Japanese Movies" }
};

const CATEGORY_CONFIGS = [
  { slug: "west-film", kind: "movie", ids: ["Q25188"] },
  { slug: "west-series", kind: "series", ids: [] },
  { slug: "anime-series", kind: "series", ids: [] },
  { slug: "anime-movie", kind: "movie", ids: [] },
  { slug: "full-chinese-drama", kind: "series", ids: [] },
  { slug: "chinese-short-drama", kind: "series", ids: [] },
  { slug: "korea-drama", kind: "series", ids: [] },
  { slug: "korea-movie", kind: "movie", ids: [] },
  { slug: "japan-drama", kind: "series", ids: [] },
  { slug: "japan-movie", kind: "movie", ids: [] }
];

const TVMAZE_CONFIGS = [
  { slug: "west-series", ids: [] },
  { slug: "full-chinese-drama", ids: [] },
  { slug: "chinese-short-drama", ids: [] },
  { slug: "korea-drama", ids: [] },
  { slug: "japan-drama", ids: [] }
];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function html(content) {
  return new Response(content, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function categoryLabel(slug, language = "id") {
  return CATEGORY_LABELS[slug]?.[language] || slug;
}

function telegramKeyboard(rows) {
  return { inline_keyboard: rows };
}

// ======================================================
// 2. TELEGRAM API
// ======================================================

async function telegram(env, method, payload = {}) {
  if (!env.TELEGRAM_BOT_TOKEN) {
    throw new Error("TELEGRAM_BOT_TOKEN is missing.");
  }

  const response = await fetch(
    "https://api.telegram.org/bot" +
    env.TELEGRAM_BOT_TOKEN +
    "/" + method,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    }
  );

  const result = await response.json();

  if (!response.ok || !result.ok) {
    throw new Error(
      result.description || "Telegram API request failed."
    );
  }

  return result;
}

async function sendMessage(env, chatId, text, keyboard = null) {
  const payload = {
    chat_id: chatId,
    text,
    parse_mode: "HTML"
  };

  if (keyboard) payload.reply_markup = keyboard;

  return telegram(env, "sendMessage", payload);
}

async function editMessage(env, chatId, messageId, text, keyboard = null) {
  const payload = {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: "HTML"
  };

  if (keyboard) payload.reply_markup = keyboard;

  return telegram(env, "editMessageText", payload);
}

async function answerCallback(env, callbackId, text = "") {
  return telegram(env, "answerCallbackQuery", {
    callback_query_id: callbackId,
    text
  });
}

// ======================================================
// 3. USER AND LANGUAGE
// ======================================================

// Assumes users has:
// telegram_id, username, first_name, language
// and telegram_id is UNIQUE.

async function saveUser(env, user) {
  await env.DB.prepare(`
    INSERT INTO users (
      telegram_id,
      username,
      first_name,
      language
    )
    VALUES (?, ?, ?, 'id')
    ON CONFLICT(telegram_id) DO UPDATE SET
      username = excluded.username,
      first_name = excluded.first_name
  `).bind(
    String(user.id),
    user.username || null,
    user.first_name || null
  ).run();
}

async function getLanguage(env, userId) {
  const row = await env.DB.prepare(`
    SELECT language
    FROM users
    WHERE telegram_id = ?
    LIMIT 1
  `).bind(String(userId)).first();

  return row?.language === "en" ? "en" : "id";
}

async function setLanguage(env, userId, language) {
  await env.DB.prepare(`
    UPDATE users
    SET language = ?
    WHERE telegram_id = ?
  `).bind(language, String(userId)).run();
}

// ======================================================
// 4. CATEGORY DATABASE
// ======================================================

async function getCategories(env, parentId = null) {
  if (parentId === null) {
    const result = await env.DB.prepare(`
      SELECT id, name, slug, parent_id
      FROM categories
      WHERE parent_id IS NULL
      ORDER BY sort_order ASC, id ASC
    `).all();

    return result.results || [];
  }

  const result = await env.DB.prepare(`
    SELECT id, name, slug, parent_id
    FROM categories
    WHERE parent_id = ?
    ORDER BY sort_order ASC, id ASC
  `).bind(parentId).all();

  return result.results || [];
}

async function getCategoryById(env, id) {
  return env.DB.prepare(`
    SELECT id, name, slug, parent_id
    FROM categories
    WHERE id = ?
    LIMIT 1
  `).bind(id).first();
}

async function getCategoryId(env, slug) {
  const row = await env.DB.prepare(`
    SELECT id
    FROM categories
    WHERE slug = ?
    LIMIT 1
  `).bind(slug).first();

  return row?.id || null;
}

// ======================================================
// 5. TELEGRAM MENUS
// ======================================================

async function showMainMenu(env, chatId, userId, messageId = null) {
  const lang = await getLanguage(env, userId);

  const rows = [
    [{
      text: lang === "en" ? "🎬 Browse Catalog" : "🎬 Jelajahi Katalog",
      callback_data: "categories"
    }],
    [{
      text: lang === "en" ? "🔎 Search" : "🔎 Cari Film",
      callback_data: "search"
    }],
    [{
      text: lang === "en" ? "❤️ Favorites" : "❤️ Favorit",
      callback_data: "favorites"
    }, {
      text: lang === "en" ? "▶️ Continue Watching" : "▶️ Lanjut Menonton",
      callback_data: "continue"
    }],
    [{
      text: lang === "en" ? "🌐 Language" : "🌐 Bahasa",
      callback_data: "language"
    }]
  ];

  const text = lang === "en"
    ? "🎬 <b>Welcome to Movies!</b>\n\nExplore our movie and series catalog."
    : "🎬 <b>Selamat datang di Movies!</b>\n\nJelajahi katalog film dan series kami.";

  const keyboard = telegramKeyboard(rows);

  if (messageId) {
    return editMessage(env, chatId, messageId, text, keyboard);
  }

  return sendMessage(env, chatId, text, keyboard);
}

async function showLanguageMenu(env, chatId, userId, messageId = null) {
  const lang = await getLanguage(env, userId);

  const keyboard = telegramKeyboard([
    [{ text: "🇮🇩 Bahasa Indonesia", callback_data: "setlang:id" }],
    [{ text: "🇬🇧 English", callback_data: "setlang:en" }],
    [{
      text: lang === "en" ? "🏠 Home" : "🏠 Menu Utama",
      callback_data: "home"
    }]
  ]);

  const text = lang === "en"
    ? "🌐 <b>Select your language</b>"
    : "🌐 <b>Pilih bahasa kamu</b>";

  if (messageId) {
    return editMessage(env, chatId, messageId, text, keyboard);
  }

  return sendMessage(env, chatId, text, keyboard);
}

async function showCategories(env, chatId, userId, messageId = null) {
  const lang = await getLanguage(env, userId);
  const categories = await getCategories(env, null);

  const rows = categories.map(category => [{
    text: categoryLabel(category.slug, lang),
    callback_data: "parent:" + category.id
  }]);

  rows.push([{
    text: lang === "en" ? "🏠 Home" : "🏠 Menu Utama",
    callback_data: "home"
  }]);

  const text = lang === "en"
    ? "🎬 <b>Categories</b>\n\nChoose a category."
    : "🎬 <b>Kategori</b>\n\nPilih kategori.";

  const keyboard = telegramKeyboard(rows);

  if (messageId) {
    return editMessage(env, chatId, messageId, text, keyboard);
  }

  return sendMessage(env, chatId, text, keyboard);
}

async function showSubcategories(env, chatId, userId, parentId, messageId) {
  const lang = await getLanguage(env, userId);
  const parent = await getCategoryById(env, parentId);

  if (!parent) {
    return sendMessage(env, chatId, "Kategori tidak ditemukan.");
  }

  const categories = await getCategories(env, parentId);

  const rows = categories.map(category => [{
    text: categoryLabel(category.slug, lang),
    callback_data: "sub:" + category.id
  }]);

  rows.push([{
    text: lang === "en" ? "⬅️ Back" : "⬅️ Kembali",
    callback_data: "categories"
  }]);

  const text =
    "📂 <b>" + escapeHtml(categoryLabel(parent.slug, lang)) +
    "</b>\n\n" +
    (lang === "en" ? "Choose a subcategory." : "Pilih subkategori.");

  return editMessage(
    env,
    chatId,
    messageId,
    text,
    telegramKeyboard(rows)
  );
}

// ======================================================
// 6. CATALOG AND TITLE DETAILS
// ======================================================

async function showSubcategoryTitles(
  env,
  chatId,
  userId,
  categoryId,
  messageId
) {
  const lang = await getLanguage(env, userId);
  const category = await getCategoryById(env, categoryId);

  if (!category) {
    return sendMessage(env, chatId, "Kategori tidak ditemukan.");
  }

  const result = await env.DB.prepare(`
    SELECT id, title, release_year
    FROM titles
    WHERE category_id = ?
      AND status = 'active'
    ORDER BY release_year DESC, title ASC
    LIMIT 20
  `).bind(categoryId).all();

  const titles = result.results || [];

  const rows = titles.map(item => [{
    text: "🎞 " + item.title +
      (item.release_year ? " (" + item.release_year + ")" : ""),
    callback_data: "title:" + item.id
  }]);

  rows.push([{
    text: lang === "en" ? "⬅️ Back" : "⬅️ Kembali",
    callback_data: "parent:" + category.parent_id
  }]);

  const text = titles.length
    ? "🎬 <b>" + escapeHtml(categoryLabel(category.slug, lang)) +
      "</b>\n\n" +
      (lang === "en" ? "Select a title:" : "Pilih judul:")
    : "🎬 <b>" + escapeHtml(categoryLabel(category.slug, lang)) +
      "</b>\n\n" +
      (lang === "en"
        ? "No titles available yet."
        : "Belum ada judul tersedia.");

  return editMessage(
    env,
    chatId,
    messageId,
    text,
    telegramKeyboard(rows)
  );
}

async function showTitleDetail(env, chatId, userId, titleId, messageId) {
  const lang = await getLanguage(env, userId);

  const title = await env.DB.prepare(`
    SELECT
      id,
      title,
      original_title,
      description,
      release_year,
      country,
      genres,
      content_kind,
      rights_status
    FROM titles
    WHERE id = ?
      AND status = 'active'
    LIMIT 1
  `).bind(titleId).first();

  if (!title) {
    return sendMessage(
      env,
      chatId,
      lang === "en" ? "Title not found." : "Judul tidak ditemukan."
    );
  }

  const description = title.description
    ? escapeHtml(title.description)
    : (lang === "en" ? "No description available." : "Deskripsi belum tersedia.");

  const text =
    "🎬 <b>" + escapeHtml(title.title) + "</b>\n\n" +
    (title.original_title
      ? "Original: " + escapeHtml(title.original_title) + "\n"
      : "") +
    "📅 " + (title.release_year || "-") + "\n" +
    "🌍 " + escapeHtml(title.country || "-") + "\n" +
    "🏷 " + escapeHtml(title.genres || "-") + "\n\n" +
    description + "\n\n" +
    (
      title.rights_status === "approved"
        ? (
          lang === "en"
            ? "Rights approved. Playback still requires an active authorized media source."
            : "Hak telah disetujui. Pemutaran tetap membutuhkan sumber media resmi yang aktif."
        )
        : (
          lang === "en"
            ? "Playback unavailable. Streaming rights are still pending."
            : "Belum bisa diputar. Hak streaming masih menunggu verifikasi."
        )
    );

  return editMessage(
    env,
    chatId,
    messageId,
    text,
    telegramKeyboard([
      [{
        text: lang === "en" ? "⬅️ Catalog" : "⬅️ Katalog",
        callback_data: "categories"
      }],
      [{
        text: lang === "en" ? "🏠 Home" : "🏠 Menu Utama",
        callback_data: "home"
      }]
    ])
  );
}

// ======================================================
// 7. SEARCH
// ======================================================

async function searchTitles(env, chatId, userId, query) {
  const lang = await getLanguage(env, userId);
  const clean = String(query || "").trim().slice(0, 100);

  if (clean.length < 2) {
    return sendMessage(
      env,
      chatId,
      lang === "en"
        ? "Enter at least 2 characters."
        : "Masukkan minimal 2 karakter."
    );
  }

  const result = await env.DB.prepare(`
    SELECT id, title, release_year
    FROM titles
    WHERE status = 'active'
      AND (title LIKE ? OR original_title LIKE ?)
    ORDER BY release_year DESC, title ASC
    LIMIT 15
  `).bind("%" + clean + "%", "%" + clean + "%").all();

  const titles = result.results || [];

  const rows = titles.map(item => [{
    text: "🎞 " + item.title +
      (item.release_year ? " (" + item.release_year + ")" : ""),
    callback_data: "title:" + item.id
  }]);

  rows.push([{
    text: lang === "en" ? "🏠 Home" : "🏠 Menu Utama",
    callback_data: "home"
  }]);

  const text = titles.length
    ? "🔎 <b>" +
      (lang === "en" ? "Search results" : "Hasil pencarian") +
      "</b>: " + escapeHtml(clean)
    : (
      lang === "en"
        ? "No results found for: "
        : "Tidak ditemukan hasil untuk: "
    ) + escapeHtml(clean);

  return sendMessage(env, chatId, text, telegramKeyboard(rows));
}

// ======================================================
// 8. WIKIDATA METADATA
// ======================================================

async function getWikidataEntities(ids) {
  const validIds = ids.filter(id => /^Q[1-9][0-9]*$/.test(id));

  if (!validIds.length) return [];

  const url = new URL("https://www.wikidata.org/w/api.php");

  url.searchParams.set("action", "wbgetentities");
  url.searchParams.set("ids", validIds.join("|"));
  url.searchParams.set("languages", "en");
  url.searchParams.set("props", "labels|descriptions|claims");
  url.searchParams.set("format", "json");

  const response = await fetch(url, {
    headers: { "User-Agent": "MoviesLoungeBot/1.0" }
  });

  if (!response.ok) {
    throw new Error("Wikidata request failed.");
  }

  const data = await response.json();

  return Object.values(data.entities || {}).filter(
    item => item && !item.missing
  );
}

function getClaimIds(entity, property) {
  return (entity.claims?.[property] || [])
    .map(claim => claim.mainsnak?.datavalue?.value?.id)
    .filter(Boolean);
}

function getWikidataYear(entity) {
  const value = entity.claims?.P577?.[0]?.mainsnak?.datavalue?.value?.time;

  if (!value) return null;

  const match = String(value).match(/[+-](\d{4})-/);

  return match ? Number(match[1]) : null;
}

async function getWikidataLabels(ids) {
  if (!ids.length) return {};

  const entities = await getWikidataEntities(ids);

  const output = {};

  for (const entity of entities) {
    output[entity.id] =
      entity.labels?.en?.value ||
      entity.labels?.id?.value ||
      entity.id;
  }

  return output;
}

async function saveMetadataSource(env, data) {
  await env.DB.prepare(`
    DELETE FROM metadata_sources
    WHERE title_id = ? AND provider = ?
  `).bind(data.titleId, data.provider).run();

  await env.DB.prepare(`
    INSERT INTO metadata_sources (
      title_id,
      provider,
      source_url,
      license_name,
      license_url,
      attribution,
      commercial_allowed,
      fetched_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `).bind(
    data.titleId,
    data.provider,
    data.sourceUrl || null,
    data.licenseName || null,
    data.licenseUrl || null,
    data.attribution || null,
    data.commercialAllowed ? 1 : 0
  ).run();
}

async function saveWikidataTitle(env, entity, categoryId, contentKind) {
  const wikidataId = entity.id;
  const title =
    entity.labels?.en?.value ||
    entity.labels?.id?.value;

  if (!title) return { skipped: true };

  const existing = await env.DB.prepare(`
    SELECT title_id
    FROM external_ids
    WHERE provider = 'wikidata'
      AND external_id = ?
    LIMIT 1
  `).bind(wikidataId).first();

  const description =
    entity.descriptions?.en?.value || null;

  const releaseYear = getWikidataYear(entity);

  const countryIds = getClaimIds(entity, "P495");
  const genreIds = getClaimIds(entity, "P136");

  const labels = await getWikidataLabels([
    ...countryIds,
    ...genreIds
  ]);

  const country = countryIds.length
    ? labels[countryIds[0]]
    : null;

  const genres = genreIds
    .map(id => labels[id])
    .filter(Boolean)
    .join(", ") || null;

  let titleId;

  if (existing) {
    titleId = existing.title_id;

    await env.DB.prepare(`
      UPDATE titles
      SET
        title = ?,
        description = ?,
        release_year = ?,
        country = ?,
        genres = ?,
        category_id = ?,
        content_kind = ?
      WHERE id = ?
    `).bind(
      title,
      description,
      releaseYear,
      country,
      genres,
      categoryId,
      contentKind,
      titleId
    ).run();

  } else {
    const inserted = await env.DB.prepare(`
      INSERT INTO titles (
        title,
        description,
        release_year,
        country,
        genres,
        category_id,
        content_kind,
        status,
        rights_status
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 'pending')
    `).bind(
      title,
      description,
      releaseYear,
      country,
      genres,
      categoryId,
      contentKind
    ).run();

    titleId = inserted.meta?.last_row_id;

    if (!titleId) {
      throw new Error("Could not create title record.");
    }

    await env.DB.prepare(`
      INSERT INTO external_ids (
        title_id,
        provider,
        external_id,
        external_url
      )
      VALUES (?, 'wikidata', ?, ?)
    `).bind(
      titleId,
      wikidataId,
      "https://www.wikidata.org/wiki/" + wikidataId
    ).run();
  }

  await saveMetadataSource(env, {
    titleId,
    provider: "wikidata",
    sourceUrl: "https://www.wikidata.org/wiki/" + wikidataId,
    licenseName: "CC0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    attribution: "Wikidata",
    commercialAllowed: true
  });

  return {
    titleId,
    wikidataId,
    action: existing ? "updated" : "inserted"
  };
}

async function bulkImportCatalog(env, config, offset = 0) {
  const categoryId = await getCategoryId(env, config.slug);

  if (!categoryId) {
    throw new Error("Category not found: " + config.slug);
  }

  const ids = config.ids || [];
  const batchSize = Math.min(Number(config.batchSize) || 10, 20);
  const batch = ids.slice(offset, offset + batchSize);

  const entities = await getWikidataEntities(batch);

  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  for (const entity of entities) {
    const instances = getClaimIds(entity, "P31");

    if (config.kind === "movie" && !instances.includes("Q11424")) {
      skipped++;
      continue;
    }

    const result = await saveWikidataTitle(
      env,
      entity,
      categoryId,
      config.kind
    );

    if (result.skipped) {
      skipped++;
    } else if (result.action === "inserted") {
      inserted++;
    } else {
      updated++;
    }
  }

  return {
    category: config.slug,
    inserted,
    updated,
    skipped,
    nextOffset: offset + batch.length,
    done: offset + batch.length >= ids.length
  };
}

// ======================================================
// 9. TVMAZE METADATA
// ======================================================

async function getTVmazeShow(showId) {
  const response = await fetch(
    "https://api.tvmaze.com/shows/" + encodeURIComponent(showId)
  );

  if (!response.ok) {
    throw new Error("TVmaze show not found: " + showId);
  }

  return response.json();
}

function cleanTVmazeSummary(summary) {
  return String(summary || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function saveTVmazeSeries(env, show, categorySlug) {
  const categoryId = await getCategoryId(env, categorySlug);

  if (!categoryId) {
    throw new Error("Category not found: " + categorySlug);
  }

  const existing = await env.DB.prepare(`
    SELECT title_id
    FROM external_ids
    WHERE provider = 'tvmaze'
      AND external_id = ?
    LIMIT 1
  `).bind(String(show.id)).first();

  let titleId;

  if (existing) {
    titleId = existing.title_id;

    await env.DB.prepare(`
      UPDATE titles
      SET
        title = ?,
        description = ?,
        release_year = ?,
        country = ?,
        category_id = ?,
        content_kind = 'series'
      WHERE id = ?
    `).bind(
      show.name,
      cleanTVmazeSummary(show.summary),
      show.premiered ? Number(show.premiered.slice(0, 4)) : null,
      show.network?.country?.name || show.webChannel?.country?.name || null,
      categoryId,
      titleId
    ).run();

  } else {
    const inserted = await env.DB.prepare(`
      INSERT INTO titles (
        title,
        description,
        release_year,
        country,
        category_id,
        content_kind,
        status,
        rights_status
      )
      VALUES (?, ?, ?, ?, ?, 'series', 'active', 'pending')
    `).bind(
      show.name,
      cleanTVmazeSummary(show.summary),
      show.premiered ? Number(show.premiered.slice(0, 4)) : null,
      show.network?.country?.name || show.webChannel?.country?.name || null,
      categoryId
    ).run();

    titleId = inserted.meta?.last_row_id;

    if (!titleId) {
      throw new Error("Could not create TVmaze title.");
    }

    await env.DB.prepare(`
      INSERT INTO external_ids (
        title_id,
        provider,
        external_id,
        external_url
      )
      VALUES (?, 'tvmaze', ?, ?)
    `).bind(
      titleId,
      String(show.id),
      show.url || null
    ).run();
  }

  await saveMetadataSource(env, {
    titleId,
    provider: "tvmaze",
    sourceUrl: show.url,
    licenseName: "TVmaze terms",
    licenseUrl: "https://www.tvmaze.com/api",
    attribution: "TVmaze",
    commercialAllowed: false
  });

  return {
    titleId,
    tvmazeId: show.id,
    action: existing ? "updated" : "inserted"
  };
}

async function bulkImportTVmaze(env, config, offset = 0) {
  const ids = config.ids || [];
  const batchSize = Math.min(Number(config.batchSize) || 10, 20);
  const batch = ids.slice(offset, offset + batchSize);

  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  for (const id of batch) {
    try {
      const show = await getTVmazeShow(id);
      const result = await saveTVmazeSeries(
        env,
        show,
        config.slug
      );

      if (result.action === "inserted") inserted++;
      else updated++;

    } catch (error) {
      skipped++;
    }
  }

  return {
    category: config.slug,
    inserted,
    updated,
    skipped,
    nextOffset: offset + batch.length,
    done: offset + batch.length >= ids.length
  };
}

// ======================================================
// 10. METADATA SYNC
// ======================================================

async function runMetadataSync(env) {
  const startedAt = new Date().toISOString();

  const summary = {
    inserted: 0,
    updated: 0,
    skipped: 0,
    results: []
  };

  for (const config of CATEGORY_CONFIGS) {
    if (!config.ids.length) continue;

    const result = await bulkImportCatalog(
      env,
      {
        ...config,
        batchSize: config.batchSize || 10
      },
      0
    );

    summary.inserted += result.inserted;
    summary.updated += result.updated;
    summary.skipped += result.skipped;
    summary.results.push(result);
  }

  for (const config of TVMAZE_CONFIGS) {
    if (!config.ids.length) continue;

    const result = await bulkImportTVmaze(
      env,
      config,
      0
    );

    summary.inserted += result.inserted;
    summary.updated += result.updated;
    summary.skipped += result.skipped;
    summary.results.push(result);
  }

  return {
    ...summary,
    startedAt,
    finishedAt: new Date().toISOString()
  };
}

// ======================================================
// 11. AUTO-SYNC TABLES AND HISTORY
// ======================================================

async function ensureAutoSyncTables(env) {
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS auto_sync_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 0,
      interval_hours INTEGER NOT NULL DEFAULT 6,
      next_sync_at TEXT,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `).run();

  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS sync_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT,
      finished_at TEXT,
      status TEXT NOT NULL,
      inserted INTEGER DEFAULT 0,
      updated INTEGER DEFAULT 0,
      skipped INTEGER DEFAULT 0,
      details TEXT
    )
  `).run();

  await env.DB.prepare(`
    INSERT OR IGNORE INTO auto_sync_settings (
      id, enabled, interval_hours, next_sync_at
    )
    VALUES (1, 0, 6, NULL)
  `).run();
}

async function getAutoSyncSettings(env) {
  await ensureAutoSyncTables(env);

  const row = await env.DB.prepare(`
    SELECT enabled, interval_hours, next_sync_at, updated_at
    FROM auto_sync_settings
    WHERE id = 1
  `).first();

  return {
    enabled: Boolean(row?.enabled),
    intervalHours: Number(row?.interval_hours || 6),
    nextSyncAt: row?.next_sync_at || null,
    updatedAt: row?.updated_at || null
  };
}

async function updateAutoSyncSettings(env, settings) {
  await ensureAutoSyncTables(env);

  const interval = Number(settings.intervalHours || 6);
  const allowed = [1, 3, 6, 12, 24];

  if (!allowed.includes(interval)) {
    throw new Error("Interval must be 1, 3, 6, 12, or 24 hours.");
  }

  const enabled = settings.enabled ? 1 : 0;

  const nextSync = enabled
    ? new Date(Date.now() + interval * 3600000).toISOString()
    : null;

  await env.DB.prepare(`
    UPDATE auto_sync_settings
    SET
      enabled = ?,
      interval_hours = ?,
      next_sync_at = ?,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = 1
  `).bind(enabled, interval, nextSync).run();

  return getAutoSyncSettings(env);
}

async function recordSyncLog(env, data) {
  await ensureAutoSyncTables(env);

  await env.DB.prepare(`
    INSERT INTO sync_logs (
      started_at,
      finished_at,
      status,
      inserted,
      updated,
      skipped,
      details
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(
    data.startedAt || new Date().toISOString(),
    data.finishedAt || new Date().toISOString(),
    data.status || "completed",
    data.inserted || 0,
    data.updated || 0,
    data.skipped || 0,
    JSON.stringify(data.details || {})
  ).run();
}

async function getSyncHistory(env) {
  await ensureAutoSyncTables(env);

  const result = await env.DB.prepare(`
    SELECT *
    FROM sync_logs
    ORDER BY id DESC
    LIMIT 50
  `).all();

  return result.results || [];
}

// ======================================================
// 12. ADMIN AUTHENTICATION
// ======================================================

function isAdminAuthorized(request, env) {
  const expected = env.ADMIN_SECRET;
  const supplied = request.headers.get("x-admin-secret") || "";

  return Boolean(expected && supplied && supplied === expected);
}

// ======================================================
// 13. ADMIN DASHBOARD
// ======================================================

function adminPage() {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Movies Admin</title>
<style>
body{background:#101114;color:#fff;font-family:Arial;margin:0;padding:20px}
main{max-width:700px;margin:auto}
section{background:#202127;padding:18px;border-radius:12px;margin-bottom:15px}
input,select,button{width:100%;box-sizing:border-box;padding:12px;margin:7px 0;border-radius:7px;border:1px solid #444;background:#303139;color:white}
button{background:#625bd7;border:0;font-weight:bold}
pre{white-space:pre-wrap;overflow-wrap:anywhere}
</style>
</head>
<body>
<main>
<h1>🎬 Movies Admin</h1>

<section>
<h3>Admin Secret</h3>
<input id="secret" type="password" placeholder="ADMIN_SECRET">
<button onclick="loadSettings()">Connect</button>
</section>

<section>
<h3>Auto-Sync</h3>
<label><input id="enabled" type="checkbox" style="width:auto"> Enable Auto-Sync</label>
<select id="interval">
<option value="1">Every 1 hour</option>
<option value="3">Every 3 hours</option>
<option value="6">Every 6 hours</option>
<option value="12">Every 12 hours</option>
<option value="24">Every 24 hours</option>
</select>
<button onclick="saveSettings()">Save Settings</button>
</section>

<section>
<h3>Metadata</h3>
<button onclick="syncNow()">Sync Now</button>
<button onclick="history()">Sync History</button>
</section>

<section>
<h3>Wikidata Bulk Import</h3>
<select id="category">
<option value="west-film">West Film</option>
<option value="west-series">West Series</option>
<option value="anime-series">Anime Series</option>
<option value="anime-movie">Anime Movie</option>
<option value="full-chinese-drama">Full-Length Chinese Drama</option>
<option value="chinese-short-drama">Short Chinese Drama</option>
<option value="korea-drama">Korea Drama</option>
<option value="korea-movie">Korea Movie</option>
<option value="japan-drama">Japan Drama</option>
<option value="japan-movie">Japan Movie</option>
</select>
<input id="wikidata" placeholder="Wikidata IDs, e.g. Q123,Q456">
<button onclick="bulkWikidata()">Import Wikidata</button>
</section>

<section>
<h3>TVmaze Bulk Import</h3>
<select id="tvcategory">
<option value="west-series">West Series</option>
<option value="full-chinese-drama">Full-Length Chinese Drama</option>
<option value="chinese-short-drama">Short Chinese Drama</option>
<option value="korea-drama">Korea Drama</option>
<option value="japan-drama">Japan Drama</option>
</select>
<input id="tvids" placeholder="TVmaze IDs, e.g. 1,2,3">
<button onclick="bulkTVmaze()">Import TVmaze</button>
</section>

<section>
<h3>Inception Test Import</h3>
<button onclick="inception()">Import Inception Metadata</button>
</section>

<section>
<h3>Response</h3>
<pre id="output">Not connected.</pre>
</section>
</main>

<script>
function auth(){
 return {"x-admin-secret":document.getElementById("secret").value.trim()};
}
function show(data){
 document.getElementById("output").textContent =
  typeof data==="string" ? data : JSON.stringify(data,null,2);
}
async function api(path,method="GET",body=null){
 const headers=auth();
 if(body!==null) headers["Content-Type"]="application/json";
 const response=await fetch(path,{
  method,headers,
  body:body===null?undefined:JSON.stringify(body)
 });
 const data=await response.json();
 if(!response.ok) throw new Error(data.error||"Request failed");
 return data;
}
async function loadSettings(){
 try{
  const d=await api("/admin/settings");
  document.getElementById("enabled").checked=d.settings.enabled;
  document.getElementById("interval").value=d.settings.intervalHours;
  show(d);
 }catch(e){show(e.message);}
}
async function saveSettings(){
 try{
  show(await api("/admin/settings","POST",{
   enabled:document.getElementById("enabled").checked,
   intervalHours:Number(document.getElementById("interval").value)
  }));
 }catch(e){show(e.message);}
}
async function syncNow(){
 try{show(await api("/admin/sync-now","POST",{}));}
 catch(e){show(e.message);}
}
async function history(){
 try{show(await api("/admin/sync-history"));}
 catch(e){show(e.message);}
}
async function bulkWikidata(){
 try{
  const ids=document.getElementById("wikidata").value.split(",").map(x=>x.trim()).filter(Boolean);
  show(await api("/admin/bulk-catalog","POST",{
   categorySlug:document.getElementById("category").value,
   ids,batchSize:10,offset:0
  }));
 }catch(e){show(e.message);}
}
async function bulkTVmaze(){
 try{
  const ids=document.getElementById("tvids").value.split(",").map(x=>Number(x.trim())).filter(Boolean);
  show(await api("/admin/bulk-tvmaze","POST",{
   categorySlug:document.getElementById("tvcategory").value,
   ids,batchSize:10,offset:0
  }));
 }catch(e){show(e.message);}
}
async function inception(){
 try{show(await api("/admin/import-inception","POST",{}));}
 catch(e){show(e.message);}
}
</script>
</body>
</html>`;
}

// ======================================================
// 14. ADMIN API
// ======================================================

async function adminRoute(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/admin" && method === "GET") {
    return html(adminPage());
  }

  if (!isAdminAuthorized(request, env)) {
    return json({ ok: false, error: "Unauthorized." }, 401);
  }

  try {
    if (path === "/admin/settings" && method === "GET") {
      return json({
        ok: true,
        settings: await getAutoSyncSettings(env)
      });
    }

    if (path === "/admin/settings" && method === "POST") {
      const body = await request.json();

      return json({
        ok: true,
        settings: await updateAutoSyncSettings(env, body)
      });
    }

    if (path === "/admin/sync-now" && method === "POST") {
      const result = await runMetadataSync(env);

      await recordSyncLog(env, {
        ...result,
        status: "completed",
        details: result
      });

      return json({ ok: true, result });
    }

    if (path === "/admin/bulk-catalog" && method === "POST") {
      const body = await request.json();

      const config = CATEGORY_CONFIGS.find(
        item => item.slug === body.categorySlug
      );

      if (!config) {
        return json({ ok: false, error: "Invalid category." }, 400);
      }

      const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];

      if (
        !ids.length ||
        ids.length > 100 ||
        ids.some(id => !/^Q[1-9][0-9]*$/.test(id))
      ) {
        return json({ ok: false, error: "Invalid Wikidata IDs." }, 400);
      }

      const result = await bulkImportCatalog(
        env,
        {
          ...config,
          ids,
          batchSize: Math.min(Number(body.batchSize) || 10, 20)
        },
        Math.max(0, Number(body.offset) || 0)
      );

      return json({ ok: true, result });
    }

    if (path === "/admin/bulk-tvmaze" && method === "POST") {
      const body = await request.json();

      const config = TVMAZE_CONFIGS.find(
        item => item.slug === body.categorySlug
      );

      if (!config) {
        return json({ ok: false, error: "Invalid TVmaze category." }, 400);
      }

      const ids = Array.isArray(body.ids) ? body.ids.map(Number) : [];

      if (
        !ids.length ||
        ids.length > 100 ||
        ids.some(id => !Number.isInteger(id) || id <= 0)
      ) {
        return json({ ok: false, error: "Invalid TVmaze IDs." }, 400);
      }

      const result = await bulkImportTVmaze(
        env,
        {
          ...config,
          ids,
          batchSize: Math.min(Number(body.batchSize) || 10, 20)
        },
        Math.max(0, Number(body.offset) || 0)
      );

      return json({ ok: true, result });
    }

    if (path === "/admin/sync-history" && method === "GET") {
      return json({
        ok: true,
        history: await getSyncHistory(env)
      });
    }

    if (path === "/admin/import-inception" && method === "POST") {
      const url = new URL("https://www.wikidata.org/w/api.php");

      url.searchParams.set("action", "wbsearchentities");
      url.searchParams.set("search", "Inception");
      url.searchParams.set("language", "en");
      url.searchParams.set("format", "json");
      url.searchParams.set("limit", "10");

      const response = await fetch(url);

      if (!response.ok) {
        throw new Error("Wikidata search failed.");
      }

      const data = await response.json();

      const ids = (data.search || [])
        .filter(item => /^Q[1-9][0-9]*$/.test(item.id))
        .map(item => item.id);

      const entities = await getWikidataEntities(ids);

      const film = entities.find(entity =>
        entity.labels?.en?.value?.toLowerCase() === "inception" &&
        getClaimIds(entity, "P31").includes("Q11424")
      );

      if (!film) {
        throw new Error("Verified Inception film entity not found.");
      }

      const categoryId = await getCategoryId(env, "west-film");

      if (!categoryId) {
        throw new Error("West Film category not found.");
      }

      const result = await saveWikidataTitle(
        env,
        film,
        categoryId,
        "movie"
      );

      return json({
        ok: true,
        result,
        rightsStatus: "pending"
      });
    }

    return json({ ok: false, error: "Endpoint not found." }, 404);

  } catch (error) {
    return json({
      ok: false,
      error: error.message || "Admin request failed."
    }, 500);
  }
}

// ======================================================
// 15. TELEGRAM UPDATE HANDLER
// ======================================================

async function handleUpdate(update, env) {
  if (update.message) {
    const message = update.message;
    const user = message.from;
    const chatId = message.chat.id;
    const text = String(message.text || "").trim();

    await saveUser(env, user);

    if (text === "/start" || text === "/menu") {
      return showMainMenu(env, chatId, user.id);
    }

    if (text === "/language") {
      return showLanguageMenu(env, chatId, user.id);
    }

    if (text === "/categories") {
      return showCategories(env, chatId, user.id);
    }

    if (text === "/search") {
      const lang = await getLanguage(env, user.id);

      return sendMessage(
        env,
        chatId,
        lang === "en"
          ? "Send the title you want to search."
          : "Kirim judul film atau series yang ingin dicari."
      );
    }

    if (text.startsWith("/search ")) {
      return searchTitles(env, chatId, user.id, text.slice(8));
    }

    if (text.startsWith("/")) {
      return sendMessage(
        env,
        chatId,
        "Gunakan /start untuk membuka menu Movies."
      );
    }

    if (text) {
      return searchTitles(env, chatId, user.id, text);
    }
  }

  if (update.callback_query) {
    const callback = update.callback_query;
    const user = callback.from;
    const chatId = callback.message?.chat?.id;
    const messageId = callback.message?.message_id;
    const data = String(callback.data || "");

    await saveUser(env, user);
    await answerCallback(env, callback.id);

    if (!chatId) return;

    if (data === "home") {
      return showMainMenu(env, chatId, user.id, messageId);
    }

    if (data === "categories") {
      return showCategories(env, chatId, user.id, messageId);
    }

    if (data === "language") {
      return showLanguageMenu(env, chatId, user.id, messageId);
    }

    if (data === "search") {
      const lang = await getLanguage(env, user.id);

      return sendMessage(
        env,
        chatId,
        lang === "en"
          ? "Send the title you want to search."
          : "Kirim judul yang ingin dicari."
      );
    }

    if (data === "favorites" || data === "continue") {
      const lang = await getLanguage(env, user.id);

      return sendMessage(
        env,
        chatId,
        lang === "en"
          ? "This feature is not connected yet."
          : "Fitur ini belum dihubungkan."
      );
    }

    if (data.startsWith("setlang:")) {
      const language = data.split(":")[1];

      if (language === "id" || language === "en") {
        await setLanguage(env, user.id, language);
        return showMainMenu(env, chatId, user.id, messageId);
      }
    }

    if (data.startsWith("parent:")) {
      const id = Number(data.split(":")[1]);

      if (Number.isInteger(id)) {
        return showSubcategories(env, chatId, user.id, id, messageId);
      }
    }

    if (data.startsWith("sub:")) {
      const id = Number(data.split(":")[1]);

      if (Number.isInteger(id)) {
        return showSubcategoryTitles(env, chatId, user.id, id, messageId);
      }
    }

    if (data.startsWith("title:")) {
      const id = Number(data.split(":")[1]);

      if (Number.isInteger(id)) {
        return showTitleDetail(env, chatId, user.id, id, messageId);
      }
    }
  }
}

// ======================================================
// 16. CLOUDFLARE WORKER ENTRY POINT
// ======================================================

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/" && request.method === "GET") {
      return new Response("MoviesLoungeBot is running.");
    }

    if (
      url.pathname === "/admin" ||
      url.pathname.startsWith("/admin/")
    ) {
      return adminRoute(request, env, url);
    }

    if (
      url.pathname === "/webhook" &&
      request.method === "POST"
    ) {
      const expected = env.TELEGRAM_WEBHOOK_SECRET;
      const supplied = request.headers.get(
        "X-Telegram-Bot-Api-Secret-Token"
      );

      if (!expected || supplied !== expected) {
        return new Response("Unauthorized", { status: 401 });
      }

      let update;

      try {
        update = await request.json();
      } catch {
        return new Response("Invalid JSON", { status: 400 });
      }

      ctx.waitUntil(
        handleUpdate(update, env).catch(error => {
          console.error("Telegram update error:", error.message);
        })
      );

      return new Response("OK");
    }

    return new Response("Not Found", { status: 404 });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      await ensureAutoSyncTables(env);

      const settings = await getAutoSyncSettings(env);

      if (!settings.enabled) return;

      const nextTime = settings.nextSyncAt
        ? new Date(settings.nextSyncAt).getTime()
        : 0;

      if (nextTime && Date.now() < nextTime) return;

      const startedAt = new Date().toISOString();

      try {
        const result = await runMetadataSync(env);

        await recordSyncLog(env, {
          ...result,
          startedAt,
          finishedAt: new Date().toISOString(),
          status: "completed",
          details: result
        });

      } catch (error) {
        await recordSyncLog(env, {
          startedAt,
          finishedAt: new Date().toISOString(),
          status: "failed",
          details: { error: error.message }
        });

      } finally {
        const nextSyncAt = new Date(
          Date.now() + settings.intervalHours * 3600000
        ).toISOString();

        await env.DB.prepare(`
          UPDATE auto_sync_settings
          SET next_sync_at = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = 1
        `).bind(nextSyncAt).run();
      }
    })());
  }
};

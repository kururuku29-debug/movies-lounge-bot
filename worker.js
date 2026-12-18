
async function telegram(env, method, payload) {
  const response = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }
  );

  const result = await response.json();
  if (!result.ok) console.error("Telegram:", result.description);
  return result;
}

// ========================================
// USER & LANGUAGE
// ========================================

async function saveUser(env, user) {
  await env.DB.prepare(`
    INSERT INTO users (telegram_id, username, first_name, language)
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

async function getLanguage(env, id) {
  const user = await env.DB.prepare(
    "SELECT language FROM users WHERE telegram_id = ?"
  ).bind(String(id)).first();

  return user?.language === "en" ? "en" : "id";
}

async function setLanguage(env, id, language) {
  await env.DB.prepare(
    "UPDATE users SET language = ? WHERE telegram_id = ?"
  ).bind(language, String(id)).run();
}

// ========================================
// CATEGORY
// ========================================

function categoryLabel(slug, name) {
  const labels = {
    west: "🌎 West",
    "west-film": "🎬 West Film",
    "west-series": "📺 West Series",
    anime: "🎌 Anime",
    "anime-series": "📺 Anime Series",
    "anime-movie": "🎬 Anime Movie",
    "chinese-drama": "🇨🇳 Chinese Drama",
    "full-chinese-drama": "🎭 Full-Length Chinese Drama",
    "chinese-short-drama": "📱 Short Chinese Drama",
    korea: "🇰🇷 Korea",
    "korea-drama": "📺 Korea Drama",
    "korea-movie": "🎬 Korea Movie",
    japan: "🇯🇵 Japan",
    "japan-drama": "📺 Japan Drama",
    "japan-movie": "🎬 Japan Movie"
  };

  return labels[slug] || name;
}

function languageMenu() {
  return {
    text:
      "🎬 Welcome to Movies!\n" +
      "Selamat datang di Movies!\n\n" +
      "Please select your language.\n" +
      "Silakan pilih bahasa:",
    reply_markup: {
      inline_keyboard: [[
        { text: "🇮🇩 Bahasa Indonesia", callback_data: "lang:id" },
        { text: "🇬🇧 English", callback_data: "lang:en" }
      ]]
    }
  };
}

function mainMenu(language) {
  const en = language === "en";

  return {
    text: en
      ? "🎬 MOVIES\n\nWelcome! What would you like to do?"
      : "🎬 MOVIES\n\nSelamat datang! Mau melakukan apa?",
    reply_markup: {
      inline_keyboard: [
        [{
          text: en ? "🎬 Explore Movies" : "🎬 Jelajahi Film",
          callback_data: "menu:movies"
        }],
        [
          {
            text: en ? "🔍 Search" : "🔍 Cari Film",
            callback_data: "menu:search"
          },
          {
            text: en ? "❤️ Favorites" : "❤️ Favorit",
            callback_data: "menu:favorites"
          }
        ],
        [{
          text: en ? "⚙️ Settings" : "⚙️ Pengaturan",
          callback_data: "menu:settings"
        }]
      ]
    }
  };
}

async function categoryMenu(env, language) {
  const en = language === "en";

  const result = await env.DB.prepare(`
    SELECT id, name, slug
    FROM categories
    WHERE parent_id IS NULL
    ORDER BY sort_order, id
  `).all();

  const keyboard = result.results.map(c => [{
    text: categoryLabel(c.slug, c.name),
    callback_data: `cat:${c.id}`
  }]);

  keyboard.push([{
    text: en ? "⬅️ Back" : "⬅️ Kembali",
    callback_data: "menu:home"
  }]);

  return {
    text: en ? "🎬 Choose a category:" : "🎬 Pilih kategori:",
    reply_markup: { inline_keyboard: keyboard }
  };
}

async function subcategoryMenu(env, categoryId, language) {
  const en = language === "en";

  const parent = await env.DB.prepare(`
    SELECT id, name, slug
    FROM categories
    WHERE id = ? AND parent_id IS NULL
  `).bind(categoryId).first();

  if (!parent) return categoryMenu(env, language);

  const result = await env.DB.prepare(`
    SELECT id, name, slug
    FROM categories
    WHERE parent_id = ?
    ORDER BY sort_order, id
  `).bind(categoryId).all();

  const keyboard = result.results.map(c => [{
    text: categoryLabel(c.slug, c.name),
    callback_data: `sub:${c.id}`
  }]);

  keyboard.push([{
    text: en ? "⬅️ Categories" : "⬅️ Kategori",
    callback_data: "menu:movies"
  }]);

  return {
    text: categoryLabel(parent.slug, parent.name),
    reply_markup: { inline_keyboard: keyboard }
  };
}

async function subcategoryPage(env, subcategoryId, language) {
  const en = language === "en";

  const category = await env.DB.prepare(`
    SELECT id, name, slug, parent_id
    FROM categories
    WHERE id = ? AND parent_id IS NOT NULL
  `).bind(subcategoryId).first();

  if (!category) return categoryMenu(env, language);

  const titles = await env.DB.prepare(`
    SELECT title, release_year
    FROM titles
    WHERE category_id = ?
      AND status = 'active'
    ORDER BY release_year DESC, title
    LIMIT 10
  `).bind(subcategoryId).all();

  let text = categoryLabel(category.slug, category.name);

  if (titles.results.length) {
    text += "\n\n" + titles.results.map(t =>
      `🎬 ${t.title}${t.release_year ? ` (${t.release_year})` : ""}`
    ).join("\n");
  } else {
    text += "\n\n" + (en
      ? "No titles available yet."
      : "Belum ada judul tersedia.");
  }

  return {
    text,
    reply_markup: {
      inline_keyboard: [
        [{
          text: en ? "⬅️ Back" : "⬅️ Kembali",
          callback_data: `cat:${category.parent_id}`
        }],
        [{
          text: en ? "🏠 Main Menu" : "🏠 Menu Utama",
          callback_data: "menu:home"
        }]
      ]
    }
  };
}

// ========================================
// TELEGRAM MESSAGES
// ========================================

async function sendMessage(env, chatId, message) {
  return telegram(env, "sendMessage", {
    chat_id: chatId,
    text: message.text,
    reply_markup: message.reply_markup
  });
}

async function editMessage(env, chatId, messageId, message) {
  return telegram(env, "editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text: message.text,
    reply_markup: message.reply_markup
  });
}

// ========================================
// WIKIDATA API
// ========================================


async function getWikidataEntities(ids, props = "labels|descriptions|claims") {
  const unique = [...new Set(ids)].filter(Boolean);

  if (!unique.length) return {};

  const allEntities = {};

  // Wikidata membatasi maksimal 50 ID per request.
  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50);

    const url = new URL("https://www.wikidata.org/w/api.php");

    url.search = new URLSearchParams({
      action: "wbgetentities",
      ids: chunk.join("|"),
      props,
      languages: "en|id",
      format: "json"
    }).toString();

    const response = await fetch(url, {
      headers: {
        "User-Agent": "MoviesLoungeBot/1.0"
      }
    });

    if (!response.ok) {
      throw new Error(
        `Wikidata Entity API failed: ${response.status}`
      );
    }

    const data = await response.json();

    if (data.error) {
      throw new Error(data.error.info || "Wikidata API error");
    }

    Object.assign(allEntities, data.entities || {});
  }

  return allEntities;
}

function claimEntityIds(claims, property) {
  return (claims?.[property] || [])
    .map(item => item.mainsnak?.datavalue?.value?.id)
    .filter(Boolean);
}

function wikidataYear(claims) {
  for (const item of claims?.P577 || []) {
    const value = item.mainsnak?.datavalue?.value?.time;
    const match = value?.match(/^[+-](\d{4})/);

    if (match) return Number(match[1]);
  }

  return null;
}

async function getCategoryId(env, slug) {
  const category = await env.DB.prepare(`
    SELECT id FROM categories
    WHERE slug = ?
    LIMIT 1
  `).bind(slug).first();

  if (!category) {
    throw new Error(`Category not found: ${slug}`);
  }

  return category.id;
}

// ========================================
// SAVE WIKIDATA TITLE
// ========================================

async function saveWikidataTitle(env, item) {
  const existing = await env.DB.prepare(`
    SELECT title_id
    FROM external_ids
    WHERE provider = 'wikidata'
      AND external_id = ?
  `).bind(item.entityId).first();

  if (existing) {
    return {
      imported: false,
      titleId: existing.title_id
    };
  }

  const sourceUrl =
    `https://www.wikidata.org/wiki/${item.entityId}`;

  const inserted = await env.DB.prepare(`
    INSERT INTO titles (
      title,
      original_title,
      description,
      release_year,
      country,
      content_kind,
      category_id,
      genres,
      status,
      rights_status
    )
    VALUES (?, ?, ?, ?, ?, 'movie', ?, ?, 'active', 'pending')
  `).bind(
    item.title,
    item.originalTitle || null,
    item.description || null,
    item.year || null,
    item.country || null,
    item.categoryId,
    JSON.stringify(item.genres || [])
  ).run();

  const titleId = inserted.meta?.last_row_id;

  if (!titleId) {
    throw new Error(`Could not save title: ${item.title}`);
  }

  await env.DB.prepare(`
    INSERT INTO external_ids (
      title_id,
      provider,
      external_id,
      external_url
    )
    VALUES (?, 'wikidata', ?, ?)
  `).bind(titleId, item.entityId, sourceUrl).run();

  await env.DB.prepare(`
    INSERT INTO metadata_sources (
      title_id,
      provider,
      source_url,
      license_name,
      license_url,
      attribution,
      commercial_allowed
    )
    VALUES (
      ?, 'wikidata', ?, 'CC0 1.0',
      'https://creativecommons.org/publicdomain/zero/1.0/',
      'Data from Wikidata (CC0)', 1
    )
  `).bind(titleId, sourceUrl).run();

  return {
    imported: true,
    titleId
  };
}

// ========================================
// IMPORT INCEPTION TEST
// ========================================

async function importInception(env) {
  const entityId = "Q25188";
  const entities = await getWikidataEntities([entityId]);
  const entity = entities[entityId];

  if (!entity || entity.missing !== undefined) {
    throw new Error("Inception was not found in Wikidata");
  }

  const claims = entity.claims || {};
  const countryIds = claimEntityIds(claims, "P495");
  const genreIds = claimEntityIds(claims, "P136");

  const related = await getWikidataEntities(
    [...countryIds, ...genreIds],
    "labels"
  );

  const labels = {};

  for (const [id, value] of Object.entries(related)) {
    labels[id] =
      value.labels?.en?.value ||
      value.labels?.id?.value ||
      id;
  }

  const categoryId = await getCategoryId(env, "west-film");

  const title =
    entity.labels?.en?.value ||
    entity.labels?.id?.value ||
    "Inception";

  const result = await saveWikidataTitle(env, {
    entityId,
    title,
    originalTitle: null,
    description: entity.descriptions?.en?.value || null,
    year: wikidataYear(claims),
    country: countryIds.map(id => labels[id]).filter(Boolean).join(", "),
    genres: genreIds.map(id => labels[id]).filter(Boolean),
    categoryId
  });

  return {
    success: true,
    ...result,
    title,
    category: "West Film",
    provider: "Wikidata",
    rightsStatus: "pending"
  };
    }

 
// ========================================
// BULK IMPORT WEST FILM
// NO SPARQL - ENTITY API ONLY
// ========================================

const WEST_FILM_IDS = [
  "Q25188",    // Inception
  "Q83495",    // The Matrix
  "Q44578",    // Titanic
  "Q24871",    // Avatar
  "Q163872",   // The Dark Knight
  "Q104123",   // Pulp Fiction
  "Q134773",   // Forrest Gump
  "Q47703",    // The Godfather
  "Q13417189", // Interstellar
  "Q483941"    // Schindler's List
];

async function bulkImportWestFilm(env, offset = 0) {
  const batchSize = 10;

  offset = Math.max(
    0,
    Math.min(WEST_FILM_IDS.length, Number(offset) || 0)
  );

  const selectedIds = WEST_FILM_IDS.slice(
    offset,
    offset + batchSize
  );

  const categoryId = await getCategoryId(env, "west-film");

  if (!selectedIds.length) {
    return {
      success: true,
      category: "West Film",
      requested: batchSize,
      received: 0,
      imported: 0,
      skipped: 0,
      failed: 0,
      nextOffset: offset,
      finished: true,
      rightsStatus: "pending"
    };
  }

  const entities = await getWikidataEntities(selectedIds);

  const validEntities = [];
  const errors = [];
  const relatedIds = [];

  for (const entityId of selectedIds) {
    const entity = entities[entityId];

    if (!entity || entity.missing !== undefined) {
      errors.push({
        entityId,
        error: "Entity not found"
      });
      continue;
    }

    const claims = entity.claims || {};
    const instanceIds = claimEntityIds(claims, "P31");

    // Q11424 = feature film.
    if (!instanceIds.includes("Q11424")) {
      errors.push({
        entityId,
        title: entity.labels?.en?.value || entityId,
        error: "Not classified as a feature film"
      });
      continue;
    }

    const countryIds = claimEntityIds(claims, "P495");
    const genreIds = claimEntityIds(claims, "P136");

    relatedIds.push(...countryIds, ...genreIds);

    validEntities.push({
      entityId,
      entity,
      countryIds,
      genreIds
    });
  }

  const relatedEntities = await getWikidataEntities(
    relatedIds,
    "labels"
  );

  const labels = {};

  for (const [id, entity] of Object.entries(relatedEntities)) {
    labels[id] =
      entity.labels?.en?.value ||
      entity.labels?.id?.value ||
      id;
  }

  let imported = 0;
  let skipped = 0;

  for (const item of validEntities) {
    const title =
      item.entity.labels?.en?.value ||
      item.entity.labels?.id?.value ||
      item.entityId;

    try {
      const result = await saveWikidataTitle(env, {
        entityId: item.entityId,
        title,
        originalTitle: null,
        description: item.entity.descriptions?.en?.value || null,
        year: wikidataYear(item.entity.claims || {}),
        country: item.countryIds
          .map(id => labels[id])
          .filter(Boolean)
          .join(", "),
        genres: item.genreIds
          .map(id => labels[id])
          .filter(Boolean),
        categoryId
      });

      if (result.imported) {
        imported++;
      } else {
        skipped++;
      }
    } catch (error) {
      errors.push({
        entityId: item.entityId,
        title,
        error: error.message
      });
    }
  }

  return {
    success: errors.length === 0,
    category: "West Film",
    provider: "Wikidata Entity API",
    requested: batchSize,
    received: selectedIds.length,
    imported,
    skipped,
    failed: errors.length,
    nextOffset: offset + selectedIds.length,
    finished: offset + selectedIds.length >= WEST_FILM_IDS.length,
    rightsStatus: "pending",
    errors
  };
}


async function fixWestFilmTitles(env) {
  const filmTitles = {
    Q25188: "Inception",
    Q83495: "The Matrix",
    Q44578: "Titanic",
    Q24871: "Avatar",
    Q163872: "The Dark Knight",
    Q104123: "Pulp Fiction",
    Q134773: "Forrest Gump",
    Q47703: "The Godfather",
    Q13417189: "Interstellar",
    Q483941: "Schindler's List"
  };

  let updated = 0;
  let skipped = 0;
  const results = [];

  for (const [entityId, title] of Object.entries(filmTitles)) {
    const result = await env.DB.prepare(`
      UPDATE titles
      SET title = ?
      WHERE id = (
        SELECT title_id
        FROM external_ids
        WHERE provider = 'wikidata'
          AND external_id = ?
        LIMIT 1
      )
    `).bind(title, entityId).run();

    if (result.meta?.changes > 0) {
      updated++;
      results.push({ entityId, title, status: "updated" });
    } else {
      skipped++;
      results.push({ entityId, title, status: "not_found" });
    }
  }

  return {
    success: true,
    category: "West Film",
    updated,
    skipped,
    results,
    rightsStatus: "pending"
  };
}

// ========================================
// ADMIN PAGE
// ========================================

function adminTestPage() {
  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Movies Admin</title>
<style>
body {
  font-family: Arial, sans-serif;
  background: #111;
  color: white;
  padding: 24px;
  max-width: 600px;
  margin: auto;
}
input, button {
  box-sizing: border-box;
  width: 100%;
  padding: 14px;
  margin: 8px 0;
  border-radius: 8px;
  border: 0;
}
button {
  background: #e0b76b;
  font-weight: bold;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: #222;
  padding: 14px;
  border-radius: 8px;
}
.card {
  background: #202020;
  padding: 16px;
  margin: 16px 0;
  border-radius: 12px;
}
</style>
</head>
<body>
<h2>🎬 Movies Admin</h2>
<p>Private catalog management</p>

<div class="card">
  <h3>🔐 Admin Secret</h3>
  <input
    id="secret"
    type="password"
    placeholder="WEBHOOK_SETUP_SECRET"
    autocomplete="off"
    required
  >
</div>

<div class="card">
  <h3>🎬 Import Inception</h3>
  <button onclick="runAction('inception')">
    Import Inception
  </button>
</div>

<div class="card">
  <h3>🌎 Bulk Import West Film</h3>
  <p>Import up to 10 titles per batch from Wikidata.</p>
  <input
    id="offset"
    type="number"
    value="0"
    min="0"
    max="10"
  >
  <button onclick="runAction('bulk')">
    Start Bulk Import
  </button>
  <div class="card">
  <h3>🛠 Fix West Film Titles</h3>
  <p>Perbaiki nama film yang masih tampil sebagai kode QID.</p>
  <button onclick="runAction('fix-titles')">
    Fix West Film Titles
  </button>
</div>
</div>

<pre id="result">Menunggu proses...</pre>

<script>
async function runAction(action) {
  const secret = document.getElementById("secret").value;
  const output = document.getElementById("result");

  if (!secret) {
    output.textContent = "Masukkan admin secret terlebih dahulu.";
    return;
  }

  output.textContent = "Sedang memproses...";

  const endpoint = action === "bulk"
  ? "/admin/bulk-west"
  : action === "fix-titles"
    ? "/admin/fix-west-titles"
    : "/admin/import-inception";

  const body = action === "bulk"
    ? JSON.stringify({
        offset: Number(document.getElementById("offset").value)
      })
    : null;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-secret": secret
      },
      body
    });

    const data = await response.json();
    output.textContent = JSON.stringify(data, null, 2);

    if (action === "bulk" && data.nextOffset !== undefined) {
      document.getElementById("offset").value = data.nextOffset;
    }

    document.getElementById("secret").value = "";
  } catch (error) {
    output.textContent = "Error: " + error.message;
  }
}
</script>
</body>
</html>`;
}

// ========================================
// TELEGRAM UPDATE HANDLER
// ========================================

async function handleUpdate(request, env) {
  const secret = request.headers.get(
    "X-Telegram-Bot-Api-Secret-Token"
  );

  if (secret !== env.TELEGRAM_WEBHOOK_SECRET) {
    return new Response("Unauthorized", { status: 401 });
  }

  const update = await request.json();

  if (update.message) {
    const message = update.message;
    const user = message.from;
    const chatId = message.chat.id;
    const text = message.text || "";

    if (!user) return new Response("OK");

    await saveUser(env, user);

    if (text === "/start" || text === "/language") {
      await sendMessage(env, chatId, languageMenu());
      return new Response("OK");
    }

    const language = await getLanguage(env, user.id);

    await sendMessage(env, chatId, {
      text: language === "en"
        ? "Please use the menu below to explore Movies."
        : "Silakan gunakan menu di bawah untuk menjelajahi Movies.",
      reply_markup: mainMenu(language).reply_markup
    });

    return new Response("OK");
  }

  if (update.callback_query) {
    const callback = update.callback_query;
    const data = callback.data || "";
    const userId = callback.from.id;
    const chatId = callback.message?.chat.id;
    const messageId = callback.message?.message_id;

    await telegram(env, "answerCallbackQuery", {
      callback_query_id: callback.id
    });

    if (!chatId || !messageId) return new Response("OK");

    if (data === "lang:id" || data === "lang:en") {
      const language = data.split(":")[1];

      await saveUser(env, callback.from);
      await setLanguage(env, userId, language);

      await editMessage(
        env, chatId, messageId, mainMenu(language)
      );

      return new Response("OK");
    }

    const language = await getLanguage(env, userId);
    const en = language === "en";

    if (data === "menu:home") {
      await editMessage(
        env, chatId, messageId, mainMenu(language)
      );

    } else if (data === "menu:movies") {
      await editMessage(
        env, chatId, messageId,
        await categoryMenu(env, language)
      );

    } else if (data.startsWith("cat:")) {
      const categoryId = Number(data.split(":")[1]);

      if (!Number.isInteger(categoryId)) {
        return new Response("OK");
      }

      await editMessage(
        env, chatId, messageId,
        await subcategoryMenu(env, categoryId, language)
      );

    } else if (data.startsWith("sub:")) {
      const subcategoryId = Number(data.split(":")[1]);

      if (!Number.isInteger(subcategoryId)) {
        return new Response("OK");
      }

      await editMessage(
        env, chatId, messageId,
        await subcategoryPage(env, subcategoryId, language)
      );

    } else if (data === "menu:settings") {
      await editMessage(env, chatId, messageId, {
        text: en
          ? "⚙️ Settings\n\nChoose your language:"
          : "⚙️ Pengaturan\n\nPilih bahasa:",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "🇮🇩 Bahasa Indonesia", callback_data: "lang:id" },
              { text: "🇬🇧 English", callback_data: "lang:en" }
            ],
            [{
              text: en ? "⬅️ Back" : "⬅️ Kembali",
              callback_data: "menu:home"
            }]
          ]
        }
      });

    } else if (data === "menu:search") {
      await editMessage(env, chatId, messageId, {
        text: en
          ? "🔍 Search\n\nSearch feature will be available soon."
          : "🔍 Pencarian\n\nFitur pencarian akan segera tersedia.",
        reply_markup: {
          inline_keyboard: [[{
            text: en ? "⬅️ Back" : "⬅️ Kembali",
            callback_data: "menu:home"
          }]]
        }
      });

    } else if (data === "menu:favorites") {
      await editMessage(env, chatId, messageId, {
        text: en
          ? "❤️ Your favorite titles will appear here."
          : "❤️ Daftar film favoritmu akan muncul di sini.",
        reply_markup: {
          inline_keyboard: [[{
            text: en ? "⬅️ Back" : "⬅️ Kembali",
            callback_data: "menu:home"
          }]]
        }
      });
    }

    return new Response("OK");
  }

  return new Response("OK");
}

// ========================================
// MAIN WORKER
// ========================================

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response("Movies Bot is running!");
    }

    if (url.pathname === "/setup-webhook") {
      if (request.method !== "GET") {
        return new Response("Method not allowed", { status: 405 });
      }

      const key = url.searchParams.get("key");

      if (!key || key !== env.WEBHOOK_SETUP_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }

      const response = await fetch(
        `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url: `${url.origin}/webhook`,
            secret_token: env.TELEGRAM_WEBHOOK_SECRET,
            allowed_updates: ["message", "callback_query"]
          })
        }
      );

      return Response.json(await response.json());
    }

    if (
      url.pathname === "/admin" ||
      url.pathname === "/admin/import-inception"
    ) {
      if (request.method === "GET") {
        return new Response(adminTestPage(), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store"
          }
        });
      }

      if (request.method === "POST") {
        const adminSecret = request.headers.get("x-admin-secret");

        if (
          !adminSecret ||
          adminSecret !== env.WEBHOOK_SETUP_SECRET
        ) {
          return Response.json(
            { success: false, error: "Unauthorized" },
            { status: 401 }
          );
        }

        try {
          const result = await importInception(env);

          return Response.json(result, {
            headers: { "Cache-Control": "no-store" }
          });
        } catch (error) {
          console.error("Inception import:", error);

          return Response.json({
            success: false,
            error: error.message || "Import failed"
          }, { status: 500 });
        }
      }

      return new Response("Method not allowed", { status: 405 });
    }

    
if (url.pathname === "/admin/fix-west-titles") {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const adminSecret = request.headers.get("x-admin-secret");

  if (!adminSecret || adminSecret !== env.WEBHOOK_SETUP_SECRET) {
    return Response.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  try {
    const result = await fixWestFilmTitles(env);

    return Response.json(result, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    console.error("Fix West Film Titles:", error);

    return Response.json({
      success: false,
      error: error.message || "Fix failed"
    }, { status: 500 });
  }
}
    
    if (url.pathname === "/admin/bulk-west") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
      }

      const adminSecret = request.headers.get("x-admin-secret");

      if (
        !adminSecret ||
        adminSecret !== env.WEBHOOK_SETUP_SECRET
      ) {
        return Response.json(
          { success: false, error: "Unauthorized" },
          { status: 401 }
        );
      }

      try {
        const body = await request.json();
        const result = await bulkImportWestFilm(
          env,
          body.offset || 0
        );

        return Response.json(result, {
          headers: { "Cache-Control": "no-store" }
        });
      } catch (error) {
        console.error("Bulk import:", error);

        return Response.json({
          success: false,
          error: error.message || "Bulk import failed"
        }, { status: 500 });
      }
    }

    if (url.pathname === "/webhook") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
      }

      try {
        return await handleUpdate(request, env);
      } catch (error) {
        console.error("Webhook error:", error);
        return new Response("Internal server error", { status: 500 });
      }
    }

    return new Response("Not found", { status: 404 });
  }
};
    

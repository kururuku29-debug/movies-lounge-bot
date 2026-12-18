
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

  if (!result.ok) {
    console.error("Telegram API error:", result.description);
  }

  return result;
}

async function saveUser(env, user) {
  const telegramId = String(user.id);

  await env.DB.prepare(`
    INSERT INTO users (telegram_id, username, first_name, language)
    VALUES (?, ?, ?, 'id')
    ON CONFLICT(telegram_id) DO UPDATE SET
      username = excluded.username,
      first_name = excluded.first_name
  `).bind(
    telegramId,
    user.username || null,
    user.first_name || null
  ).run();
}

async function getLanguage(env, telegramId) {
  const user = await env.DB.prepare(
    "SELECT language FROM users WHERE telegram_id = ?"
  ).bind(String(telegramId)).first();

  return user?.language === "en" ? "en" : "id";
}

async function setLanguage(env, telegramId, language) {
  await env.DB.prepare(
    "UPDATE users SET language = ? WHERE telegram_id = ?"
  ).bind(language, String(telegramId)).run();
}

function categoryLabel(slug, name, language) {
  if (language !== "en") {
    const labels = {
      "west": "🌎 West",
      "west-film": "🎬 West Film",
      "west-series": "📺 West Series",
      "anime": "🎌 Anime",
      "anime-series": "📺 Anime Series",
      "anime-movie": "🎬 Anime Movie",
      "chinese-drama": "🇨🇳 Chinese Drama",
      "chinese-full-drama": "🎭 Full-Length Chinese Drama",
      "chinese-short-drama": "📱 Short Chinese Drama",
      "korea": "🇰🇷 Korea",
      "korea-drama": "📺 Korea Drama",
      "korea-movie": "🎬 Korea Movie",
      "japan": "🇯🇵 Japan",
      "japan-drama": "📺 Japan Drama",
      "japan-movie": "🎬 Japan Movie"
    };

    return labels[slug] || name;
  }

  const labels = {
    "west": "🌎 West",
    "west-film": "🎬 West Film",
    "west-series": "📺 West Series",
    "anime": "🎌 Anime",
    "anime-series": "📺 Anime Series",
    "anime-movie": "🎬 Anime Movie",
    "chinese-drama": "🇨🇳 Chinese Drama",
    "chinese-full-drama": "🎭 Full-Length Chinese Drama",
    "chinese-short-drama": "📱 Short Chinese Drama",
    "korea": "🇰🇷 Korea",
    "korea-drama": "📺 Korea Drama",
    "korea-movie": "🎬 Korea Movie",
    "japan": "🇯🇵 Japan",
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
      inline_keyboard: [
        [
          {
            text: "🇮🇩 Bahasa Indonesia",
            callback_data: "lang:id"
          },
          {
            text: "🇬🇧 English",
            callback_data: "lang:en"
          }
        ]
      ]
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

  const result = await env.DB.prepare(
    `SELECT id, name, slug
     FROM categories
     WHERE parent_id IS NULL
     ORDER BY sort_order, id`
  ).all();

  const keyboard = result.results.map(category => [{
    text: categoryLabel(category.slug, category.name, language),
    callback_data: `cat:${category.id}`
  }]);

  keyboard.push([{
    text: en ? "⬅️ Back" : "⬅️ Kembali",
    callback_data: "menu:home"
  }]);

  return {
    text: en ? "🎬 Choose a category:" : "🎬 Pilih kategori:",
    reply_markup: {
      inline_keyboard: keyboard
    }
  };
}

async function subcategoryMenu(env, categoryId, language) {
  const en = language === "en";

  const parent = await env.DB.prepare(
    "SELECT id, name, slug FROM categories WHERE id = ? AND parent_id IS NULL"
  ).bind(categoryId).first();

  if (!parent) {
    return categoryMenu(env, language);
  }

  const result = await env.DB.prepare(
    `SELECT id, name, slug
     FROM categories
     WHERE parent_id = ?
     ORDER BY sort_order, id`
  ).bind(categoryId).all();

  const keyboard = result.results.map(category => [{
    text: categoryLabel(category.slug, category.name, language),
    callback_data: `sub:${category.id}`
  }]);

  keyboard.push([{
    text: en ? "⬅️ Categories" : "⬅️ Kategori",
    callback_data: "menu:movies"
  }]);

  return {
    text: categoryLabel(parent.slug, parent.name, language),
    reply_markup: {
      inline_keyboard: keyboard
    }
  };
}

async function subcategoryPage(env, subcategoryId, language) {
  const en = language === "en";

  const category = await env.DB.prepare(
    `SELECT id, name, slug, parent_id
     FROM categories
     WHERE id = ? AND parent_id IS NOT NULL`
  ).bind(subcategoryId).first();

  if (!category) {
    return categoryMenu(env, language);
  }

  const parent = await env.DB.prepare(
    "SELECT id FROM categories WHERE id = ?"
  ).bind(category.parent_id).first();

  return {
    text:
      `${categoryLabel(category.slug, category.name, language)}\n\n` +
      (en
        ? "No titles available yet. The catalog will appear here when connected."
        : "Belum ada judul tersedia. Katalog akan muncul di sini setelah dihubungkan."),
    reply_markup: {
      inline_keyboard: [
        [{
          text: en ? "⬅️ Back" : "⬅️ Kembali",
          callback_data: `cat:${parent.id}`
        }],
        [{
          text: en ? "🏠 Main Menu" : "🏠 Menu Utama",
          callback_data: "menu:home"
        }]
      ]
    }
  };
}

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

async function handleUpdate(request, env) {
  const secret = request.headers.get(
    "X-Telegram-Bot-Api-Secret-Token"
  );

  if (secret !== env.TELEGRAM_WEBHOOK_SECRET) {
    return new Response("Unauthorized", { status: 401 });
  }

  const update = await request.json();

  // Handle normal messages
  if (update.message) {
    const message = update.message;
    const user = message.from;
    const chatId = message.chat.id;
    const text = message.text || "";

    if (!user) return new Response("OK");

    await saveUser(env, user);

    if (text === "/start") {
      await sendMessage(env, chatId, languageMenu());
      return new Response("OK");
    }

    if (text === "/language") {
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

  // Handle button clicks
  if (update.callback_query) {
    const callback = update.callback_query;
    const data = callback.data || "";
    const userId = callback.from.id;
    const chatId = callback.message?.chat.id;
    const messageId = callback.message?.message_id;

    await telegram(env, "answerCallbackQuery", {
      callback_query_id: callback.id
    });

    if (!chatId || !messageId) {
      return new Response("OK");
    }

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
        env,
        chatId,
        messageId,
        await categoryMenu(env, language)
      );

    } else if (data.startsWith("cat:")) {
      const categoryId = Number(data.split(":")[1]);

      if (!Number.isInteger(categoryId)) {
        return new Response("OK");
      }

      await editMessage(
        env,
        chatId,
        messageId,
        await subcategoryMenu(env, categoryId, language)
      );

    } else if (data.startsWith("sub:")) {
      const subcategoryId = Number(data.split(":")[1]);

      if (!Number.isInteger(subcategoryId)) {
        return new Response("OK");
      }

      await editMessage(
        env,
        chatId,
        messageId,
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
              {
                text: "🇮🇩 Bahasa Indonesia",
                callback_data: "lang:id"
              },
              {
                text: "🇬🇧 English",
                callback_data: "lang:en"
              }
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response("Movies Bot is running!");
    }

    // Webhook setup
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

    // Telegram webhook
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
    

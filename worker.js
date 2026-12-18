
async function telegram(env, method, payload) {
  const response = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }
  );

  return response.json();
}

async function saveUser(env, user) {
  const telegramId = String(user.id);
  const username = user.username || null;
  const firstName = user.first_name || null;

  const existing = await env.DB.prepare(
    "SELECT id FROM users WHERE telegram_id = ?"
  ).bind(telegramId).first();

  if (existing) {
    await env.DB.prepare(
      "UPDATE users SET username = ?, first_name = ? WHERE telegram_id = ?"
    ).bind(username, firstName, telegramId).run();
  } else {
    await env.DB.prepare(
      "INSERT INTO users (telegram_id, username, first_name, language) VALUES (?, ?, ?, 'id')"
    ).bind(telegramId, username, firstName).run();
  }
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
          { text: "🇮🇩 Bahasa Indonesia", callback_data: "lang:id" },
          { text: "🇬🇧 English", callback_data: "lang:en" }
        ]
      ]
    }
  };
}

function mainMenu(language) {
  const english = language === "en";

  return {
    text: english
      ? "🎬 MOVIES\n\nWelcome! What would you like to do?"
      : "🎬 MOVIES\n\nSelamat datang! Mau melakukan apa?",
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: english ? "🎬 Movies" : "🎬 Jelajahi Film",
            callback_data: "menu:movies"
          }
        ],
        [
          {
            text: english ? "🔍 Search" : "🔍 Cari Film",
            callback_data: "menu:search"
          },
          {
            text: english ? "❤️ Favorites" : "❤️ Favorit",
            callback_data: "menu:favorites"
          }
        ],
        [
          {
            text: english ? "⚙️ Settings" : "⚙️ Pengaturan",
            callback_data: "menu:settings"
          }
        ]
      ]
    }
  };
}

function categoryMenu(language) {
  const english = language === "en";

  return {
    text: english
      ? "🎬 Choose a category:"
      : "🎬 Pilih kategori:",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "🌎 West", callback_data: "cat:west" },
          { text: "🎌 Anime", callback_data: "cat:anime" }
        ],
        [
          { text: "🇨🇳 Chinese Drama", callback_data: "cat:china" }
        ],
        [
          { text: "🇰🇷 Korea", callback_data: "cat:korea" },
          { text: "🇯🇵 Japan", callback_data: "cat:japan" }
        ],
        [
          {
            text: english ? "⬅️ Back" : "⬅️ Kembali",
            callback_data: "menu:home"
          }
        ]
      ]
    }
  };
}

async function showMessage(env, chatId, message) {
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

  // Pesan biasa
  if (update.message) {
    const message = update.message;
    const chatId = message.chat.id;
    const user = message.from;
    const text = message.text || "";

    if (!user) return new Response("OK");

    await saveUser(env, user);

    if (text === "/start") {
      await showMessage(env, chatId, languageMenu());
      return new Response("OK");
    }

    const language = await getLanguage(env, user.id);

    if (text === "/language") {
      await showMessage(env, chatId, languageMenu());
      return new Response("OK");
    }

    await showMessage(env, chatId, {
      text: language === "en"
        ? "Please use the menu below to explore Movies."
        : "Silakan gunakan menu di bawah untuk menjelajahi Movies.",
      reply_markup: mainMenu(language).reply_markup
    });

    return new Response("OK");
  }

  // Tombol interaktif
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
        env,
        chatId,
        messageId,
        mainMenu(language)
      );

      return new Response("OK");
    }

    const language = await getLanguage(env, userId);
    const english = language === "en";

    if (data === "menu:home") {
      await editMessage(
        env, chatId, messageId, mainMenu(language)
      );
    } else if (data === "menu:movies") {
      await editMessage(
        env, chatId, messageId, categoryMenu(language)
      );
    } else if (data === "menu:settings") {
      await editMessage(env, chatId, messageId, {
        text: english
          ? "⚙️ Settings\n\nChoose your language:"
          : "⚙️ Pengaturan\n\nPilih bahasa:",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "🇮🇩 Bahasa Indonesia", callback_data: "lang:id" },
              { text: "🇬🇧 English", callback_data: "lang:en" }
            ],
            [
              {
                text: english ? "⬅️ Back" : "⬅️ Kembali",
                callback_data: "menu:home"
              }
            ]
          ]
        }
      });
    } else if (data === "menu:search") {
      await editMessage(env, chatId, messageId, {
        text: english
          ? "🔍 Search\n\nMovie search will be available soon."
          : "🔍 Pencarian\n\nFitur pencarian film akan segera tersedia.",
        reply_markup: {
          inline_keyboard: [[
            {
              text: english ? "⬅️ Back" : "⬅️ Kembali",
              callback_data: "menu:home"
            }
          ]]
        }
      });
    } else if (data === "menu:favorites") {
      await editMessage(env, chatId, messageId, {
        text: english
          ? "❤️ Your favorites will appear here."
          : "❤️ Daftar film favoritmu akan muncul di sini.",
        reply_markup: {
          inline_keyboard: [[
            {
              text: english ? "⬅️ Back" : "⬅️ Kembali",
              callback_data: "menu:home"
            }
          ]]
        }
      });
    } else if (data.startsWith("cat:")) {
      await editMessage(env, chatId, messageId, {
        text: english
          ? "🎬 This category is being prepared. The catalog will be connected soon."
          : "🎬 Kategori ini sedang disiapkan. Katalog akan segera dihubungkan.",
        reply_markup: {
          inline_keyboard: [[
            {
              text: english ? "⬅️ Categories" : "⬅️ Kategori",
              callback_data: "menu:movies"
            }
          ]]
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

    // One-time webhook setup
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

    if (url.pathname === "/webhook") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
      }

      try {
        return await handleUpdate(request, env);
      } catch (error) {
        return new Response("Internal server error", { status: 500 });
      }
    }

    return new Response("Not found", { status: 404 });
  }
};
                                       

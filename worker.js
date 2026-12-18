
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
            allowed_updates: ["message"]
          })
        }
      );

      const result = await response.json();

      return Response.json(result);
    }

    // Telegram webhook
    if (url.pathname === "/webhook") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
      }

      const webhookSecret = request.headers.get(
        "X-Telegram-Bot-Api-Secret-Token"
      );

      if (webhookSecret !== env.TELEGRAM_WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }

      const update = await request.json();
      const message = update.message;

      if (!message) return new Response("OK");

      const chatId = message.chat.id;
      const text = message.text || "";

      if (text === "/start") {
        await fetch(
          `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: chatId,
              text:
                "🎬 Selamat datang di Movies!\n\n" +
                "Temukan film dan serial favoritmu di sini.\n\n" +
                "Pilih menu untuk mulai menjelajah."
            })
          }
        );
      }

      return new Response("OK");
    }

    return new Response("Not found", { status: 404 });
  }
};
                

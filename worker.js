
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response("Movies Bot is running!", {
        headers: { "Content-Type": "text/plain" }
      });
    }

    if (url.pathname === "/webhook") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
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
              text: "🎬 Selamat datang di Movies!\n\nTemukan film dan serial favoritmu di sini.\n\nPilih menu untuk mulai menjelajah."
            })
          }
        );
      }

      return new Response("OK");
    }

    return new Response("Not found", { status: 404 });
  }
};
            

import { app } from "@b-cms/core";
import { serve } from "@hono/node-server";

serve({ fetch: app.fetch, port: 3000 }, (info) => {
  console.log(`b-cms starter running at http://localhost:${info.port}`);
});

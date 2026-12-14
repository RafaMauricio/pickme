import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Em produção a API também serve a app web (web/dist), tudo no mesmo endereço
export function serveWeb(app) {
  const dist = process.env.WEB_DIST || fileURLToPath(new URL('../../web/dist', import.meta.url));
  if (!existsSync(join(dist, 'index.html'))) return;
  app.use(express.static(dist));
  app.get(/^\/(?!auth|punches|locations|employees|reports|corrections|audit|dashboard|backups|schedules|absences|leave|push|health).*/, (_req, res) => res.sendFile(join(dist, 'index.html')));
  console.log('A servir a app web a partir de', dist);
}

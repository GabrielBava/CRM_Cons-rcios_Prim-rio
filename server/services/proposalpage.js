'use strict';
/**
 * Página da proposta para hospedar no site da Vero (ex.: https://veroconsorciosbr.com.br/proposta/<código>): um único
 * arquivo HTML com o estilo, o script e o logotipo embutidos, já apontando para o CRM. No site, a pasta /proposta recebe
 * este index.html e um .htaccess que manda /proposta/<código> para ele; o cliente vê só o endereço do site.
 */
const { forbidden, notFound } = require('../util');
const { getSetting } = require('../db');

const HTACCESS = `# Página da proposta da Vero: /proposta/<código> abre o index.html desta pasta
RewriteEngine On
RewriteCond %{REQUEST_FILENAME} !-f
RewriteRule ^([A-Za-z0-9_-]{16,64})/?$ index.html [L]
`;

const dataUri = (fs, file, mime) => `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
/** Escapa o fechamento de tags dentro do conteúdo embutido (o script e o estilo não podem encerrar o bloco). */
const inline = (code) => String(code).replace(/<\/(script|style)/gi, '<\\/$1');

function siteFile(db, user, { origin } = {}) {
  if (!['admin', 'gestor'].includes(user.role)) throw forbidden('O arquivo da página da proposta é baixado pela liderança.');
  // fs e path só aqui: a versão de teste no navegador não tem os arquivos
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '..', '..', 'public');
  const read = (rel) => {
    const f = path.join(dir, rel);
    if (!fs.existsSync(f)) throw notFound(`Arquivo ${rel} não encontrado no servidor.`);
    return f;
  };
  const api = String(process.env.PUBLIC_URL || getSetting(db, 'public_url') || origin || '').replace(/\/+$/, '');
  const cfg = {
    api,
    logos: {
      consorcio: dataUri(fs, read('img/vero-logo-light.webp'), 'image/webp'),
      planejamento: dataUri(fs, read('img/vero-planejamento-light.png'), 'image/png'),
    },
  };
  cfg.logo = cfg.logos.consorcio;
  let html = fs.readFileSync(read('proposta/index.html'), 'utf8');
  const css = fs.readFileSync(read('proposta/proposta.css'), 'utf8');
  const js = fs.readFileSync(read('proposta/proposta.js'), 'utf8');
  html = html
    .replace('<link rel="icon" type="image/png" href="/img/favicon.png">', `<link rel="icon" type="image/png" href="${dataUri(fs, read('img/favicon.png'), 'image/png')}">`)
    .replace('<link rel="stylesheet" href="/proposta/proposta.css">', () => `<style>\n${inline(css)}\n</style>`)
    .replace('<script src="/proposta/proposta.js"></script>', () => `<script>window.VERO_PROPOSTA = ${inline(JSON.stringify(cfg))};</script>\n<script>\n${inline(js)}\n</script>`);
  return { filename: 'index.html', html, htaccess: HTACCESS, api };
}

module.exports = { siteFile, HTACCESS };

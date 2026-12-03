// @ts-check
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://omniabus.org',
  output: 'static',
  trailingSlash: 'always',
  // Stylesheets as files only, so the Content-Security-Policy can forbid inline styles.
  build: { inlineStylesheets: 'never', format: 'directory' },
  devToolbar: { enabled: false },
});

/**
 * Theme handling
 */
import { STORAGE_KEYS } from './config.js';

const THEMES = ['cyan', 'pink', 'oled', 'amber', 'emerald', 'lavender', 'arctic', 'violet'];

export function setTheme(theme) {
  if (!THEMES.includes(theme)) theme = 'cyan';
  document.documentElement.setAttribute('data-theme', theme);
  try {
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
  } catch {}
  document.querySelectorAll('.theme-btn').forEach(b => {
    b.classList.toggle('active', b.classList.contains('theme-' + theme));
  });
}

/** Тема: сохранённый выбор зрителя, иначе тема стримера из реестра. */
export function initTheme(streamerTheme = 'cyan') {
  let saved = null;
  try {
    saved = localStorage.getItem(STORAGE_KEYS.THEME);
  } catch {}
  setTheme(saved || streamerTheme);
}

// Expose globally for inline onclick compatibility if needed
if (typeof window !== 'undefined') {
  window.setTheme = setTheme;
}

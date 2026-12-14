/**
 * Mikkleo Games — общие константы фронтенда.
 * Данные каталога приходят с сервера (api/catalog.php); здесь только справочники и настройки UI.
 */

export const STATUS_MAP = {
  completed: { label: 'Пройдено', emoji: '✅', class: 'status-completed' },
  in_progress: { label: 'В процессе', emoji: '⏳', class: 'status-in_progress' },
  planned: { label: 'В планах', emoji: '📌', class: 'status-planned' },
  dropped: { label: 'Брошено', emoji: '❌', class: 'status-dropped' },
  on_hold: { label: 'Приостановлено', emoji: '⏸️', class: 'status-on_hold' },
  none: { label: 'Не начато', emoji: '🆕', class: 'status-none' }
};

/**
 * Канонические жанровые группы.
 * В каталоге жанры смешанные: Playnite отдаёт русские («Экшены», «Ролевые игры»),
 * Steam-экспорт — английские («Action», «RPG»). tokens — lowercase-подстроки,
 * по которым строка жанра игры относится к группе (матч через includes).
 * Порядок групп важен: он задаёт приоритет при выборе «главного» жанра игры.
 */
export const GENRE_GROUPS = {
  action:     { label: 'Экшены',                  tokens: ['экшен', 'action'] },
  rpg:        { label: 'Ролевые (RPG)',           tokens: ['ролев', 'рпг', 'rpg', 'jrpg'] },
  adventure:  { label: 'Приключения',             tokens: ['приключен', 'adventure'] },
  indie:      { label: 'Инди',                    tokens: ['инди', 'indie'] },
  strategy:   { label: 'Стратегии',               tokens: ['стратег', 'strategy'] },
  simulation: { label: 'Симуляторы',              tokens: ['симулятор', 'simulation', 'simulator'] },
  casual:     { label: 'Казуальные',              tokens: ['казуал', 'casual'] },
  shooter:    { label: 'Шутеры',                  tokens: ['шутер', 'shooter', 'fps'] },
  platformer: { label: 'Платформеры',             tokens: ['платформер', 'platformer', 'метроидван', 'metroidvania'] },
  puzzle:     { label: 'Пазлы / Головоломки',     tokens: ['пазл', 'головоломк', 'puzzle'] },
  racing:     { label: 'Гонки',                   tokens: ['гонк', 'racing'] },
  sports:     { label: 'Спортивные',              tokens: ['спорт', 'sports'] },
  fighting:   { label: 'Файтинги',                tokens: ['файтинг', 'fighting'] },
  arcade:     { label: 'Аркады',                  tokens: ['аркад', 'arcade'] },
  card:       { label: 'Карточные / Настольные',  tokens: ['карточн', 'настольн', 'card', 'board games'] },
  mmo:        { label: 'Многопользовательские',   tokens: ['многопользовательск', 'massively', 'mmorpg', 'mmo', 'ммо'] },
  free:       { label: 'Бесплатные (F2P)',        tokens: ['бесплатн', 'free to play', 'f2p'] },
  early:      { label: 'Ранний доступ',           tokens: ['ранний доступ', 'early access'] }
};

export const STORAGE_KEYS = {
  VIEW_MODE: 'strimpolka_view_mode',
  THEME: 'strimpolka_theme'
};

export const UI = {
  DEFAULT_VISIBLE: 36,
  LOAD_MORE_STEP: 36,
  SEARCH_DEBOUNCE: 120,
  TOAST_DURATION: 2600
};

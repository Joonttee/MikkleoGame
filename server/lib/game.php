<?php
declare(strict_types=1);

/** Допустимые статусы (те же, что в MikkleoGame). */
const GAME_STATUSES = ['none', 'in_progress', 'completed', 'planned', 'dropped', 'on_hold'];

/** Русские подписи статусов: в таблице можно писать и их. */
const GAME_STATUS_ALIASES = [
    'не начато' => 'none',
    'в процессе' => 'in_progress',
    'пройдено' => 'completed',
    'в планах' => 'planned',
    'брошено' => 'dropped',
    'приостановлено' => 'on_hold',
];

/** Поля, по которым идёт синхронизация с таблицей и сравнение изменений. */
const GAME_SYNC_FIELDS = ['title', 'genre', 'platform', 'year', 'status', 'isMultiplayer', 'isCoop', 'hidden'];

function game_status(?string $raw): string
{
    $v = mb_strtolower(trim((string)$raw));
    if ($v === '') {
        return 'none';
    }
    if (in_array($v, GAME_STATUSES, true)) {
        return $v;
    }
    if (isset(GAME_STATUS_ALIASES[$v])) {
        return GAME_STATUS_ALIASES[$v];
    }
    throw new InvalidArgumentException("Unknown status: $raw");
}

/** Булево значение из JSON или из ячейки таблицы («TRUE», «да», «1»...). */
function game_bool($raw): bool
{
    if (is_bool($raw)) {
        return $raw;
    }
    if (is_int($raw)) {
        return $raw !== 0;
    }
    $v = mb_strtolower(trim((string)$raw));
    return in_array($v, ['true', '1', 'yes', 'да', 'y', '+', 'x'], true);
}

/** Год из JSON или из ячейки. Пустое значение = null. */
function game_year($raw): ?int
{
    if ($raw === null || $raw === '') {
        return null;
    }
    if (!is_numeric($raw)) {
        throw new InvalidArgumentException('Year must be a number');
    }
    $y = (int)$raw;
    if ($y < 1950 || $y > 2100) {
        throw new InvalidArgumentException('Year out of range');
    }
    return $y;
}

function game_text($raw, int $max, string $field): string
{
    $s = trim((string)($raw ?? ''));
    if (mb_strlen($s) > $max) {
        throw new InvalidArgumentException("$field is too long");
    }
    return $s;
}

/** Детерминированный id по названию и году. Нужен для строк таблицы без id. */
function game_id_for(string $title, ?int $year): string
{
    return 'g' . substr(sha1(mb_strtolower(trim($title)) . '|' . (string)$year), 0, 12);
}

/**
 * Приводит запись к общей схеме.
 * $in — входные данные (JSON или строка таблицы), $existing — текущая запись (если есть).
 * Поля, которых нет во входе, берутся из $existing. Неизвестные поля $existing сохраняются
 * (например, image или desc из старых данных).
 */
function game_normalize(array $in, ?array $existing = null): array
{
    $base = $existing ?? [];
    $pick = static fn(string $k) => array_key_exists($k, $in) ? $in[$k] : ($base[$k] ?? null);

    $title = game_text($pick('title'), 200, 'title');
    if ($title === '') {
        throw new InvalidArgumentException('title is required');
    }
    $year = game_year($pick('year'));
    $id = trim((string)($pick('id') ?? ''));
    if ($id === '') {
        $id = game_id_for($title, $year);
    }

    $game = $base;
    $game['id'] = $id;
    $game['title'] = $title;
    $game['genre'] = game_text($pick('genre'), 200, 'genre');
    $game['platform'] = game_text($pick('platform'), 100, 'platform');
    $game['year'] = $year;
    $game['status'] = game_status((string)$pick('status'));
    $game['isMultiplayer'] = game_bool($pick('isMultiplayer') ?? false);
    $game['isCoop'] = game_bool($pick('isCoop') ?? false);
    $game['hidden'] = game_bool($pick('hidden') ?? false);
    if (array_key_exists('desc', $in) || array_key_exists('desc', $base)) {
        $game['desc'] = game_text($pick('desc'), 2000, 'desc');
    }
    return $game;
}

/** Поля для сравнения: одинаковый вид для сайта и таблицы. */
function game_sync_fields(array $game): array
{
    $out = [];
    foreach (GAME_SYNC_FIELDS as $f) {
        $v = $game[$f] ?? null;
        $out[$f] = match ($f) {
            'year' => $v === null || $v === '' ? null : (int)$v,
            'isMultiplayer', 'isCoop', 'hidden' => (bool)$v,
            'status' => (string)($v ?: 'none'),
            default => trim((string)($v ?? '')),
        };
    }
    return $out;
}

<?php
declare(strict_types=1);

/** Идентификатор стримера: только строчные латинские буквы, цифры, дефис. */
function valid_streamer_id(string $id): bool
{
    return (bool)preg_match('/^[a-z0-9][a-z0-9-]{1,31}$/', $id);
}

/** Все стримеры из реестра data/streamers.json. */
function streamers_all(): array
{
    $registry = store_read(APP_ROOT . '/data/streamers.json');
    $list = $registry['streamers'] ?? [];
    return is_array($list) ? array_values(array_filter($list, 'is_array')) : [];
}

function streamer_by_id(string $id): ?array
{
    if (!valid_streamer_id($id)) {
        return null;
    }
    foreach (streamers_all() as $s) {
        if (($s['id'] ?? null) === $id) {
            return $s;
        }
    }
    return null;
}

/** Стример по имени хоста, например lunar1ya.strimpolka.ru. */
function streamer_by_host(string $host): ?array
{
    $host = strtolower($host);
    foreach (streamers_all() as $s) {
        if (strtolower((string)($s['host'] ?? '')) === $host) {
            return $s;
        }
    }
    return null;
}

/** Путь к файлу каталога стримера. Проверяет id, чтобы не выйти за пределы data/. */
function games_path(string $streamerId): string
{
    if (!valid_streamer_id($streamerId)) {
        throw new InvalidArgumentException('Bad streamer id');
    }
    return APP_ROOT . '/data/' . $streamerId . '/games.json';
}

function sync_state_path(string $streamerId): string
{
    if (!valid_streamer_id($streamerId)) {
        throw new InvalidArgumentException('Bad streamer id');
    }
    return APP_ROOT . '/data/' . $streamerId . '/sync_state.json';
}

<?php
/** Публичный каталог стримера (по Host). Скрытые игры не отдаются. */
require __DIR__ . '/../server/lib/app.php';

require_method('GET');
$streamer = streamer_by_host(request_host());
if ($streamer === null) {
    json_error('Unknown streamer', 404);
}

$public = [];
foreach (store_read(games_path($streamer['id'])) as $g) {
    if (!is_array($g) || !empty($g['hidden'])) {
        continue;
    }
    $public[] = [
        'id' => $g['id'] ?? null,
        'title' => $g['title'] ?? '',
        'genre' => $g['genre'] ?? '',
        'platform' => $g['platform'] ?? '',
        'year' => $g['year'] ?? null,
        'status' => $g['status'] ?? 'none',
        'isMultiplayer' => (bool)($g['isMultiplayer'] ?? false),
        'isCoop' => (bool)($g['isCoop'] ?? false),
        'image' => $g['image'] ?? '',
        'desc' => $g['desc'] ?? '',
        'updatedAt' => $g['updatedAt'] ?? null,
    ];
}

json_out([
    'streamer' => [
        'id' => $streamer['id'],
        'name' => $streamer['name'],
        'twitch_login' => $streamer['twitch_login'],
        'theme' => $streamer['theme'] ?? 'cyan',
    ],
    'games' => $public,
    'generatedAt' => now_iso(),
]);

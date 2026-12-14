<?php
/** Все игры стримера, включая скрытые. Только владелец. */
require __DIR__ . '/../server/lib/app.php';

require_method('GET');
$streamer = auth_require_owner();
json_out([
    'streamer' => $streamer['id'],
    'games' => array_values(array_filter(store_read(games_path($streamer['id'])), 'is_array')),
]);

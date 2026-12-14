<?php
/** Состояние входа для текущего поддомена. Публичный: не раскрывает ничего секретного. */
require __DIR__ . '/../server/lib/app.php';

require_method('GET');
$streamer = streamer_by_host(request_host());
if ($streamer === null) {
    json_error('Unknown streamer', 404);
}
json_out([
    'streamer' => $streamer['id'],
    'isOwner' => auth_session_for($streamer) !== null,
    'loginUrl' => 'api/auth_login.php',
]);

<?php
/** Начало входа владельца: редирект на Twitch. */
require __DIR__ . '/../server/lib/app.php';

require_method('GET');
$streamer = streamer_by_host(request_host());
if ($streamer === null) {
    json_error('Unknown streamer', 404);
}
if (empty($streamer['twitch_id'])) {
    json_error('Owner is not configured for this streamer', 403);
}
header('Location: ' . auth_authorize_url($streamer, request_host()), true, 302);
exit;

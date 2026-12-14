<?php
/** Ручной запуск синхронизации с таблицей. Только владелец. */
require __DIR__ . '/../server/lib/app.php';

require_method('POST');
if (!isset($_SERVER['HTTP_X_REQUESTED_WITH'])) {
    json_error('Missing X-Requested-With header', 400);
}
$streamer = auth_require_owner();
try {
    json_out(sync_streamer($streamer));
} catch (RuntimeException $e) {
    error_log('sync failed for ' . $streamer['id'] . ': ' . $e->getMessage());
    json_error('Sync failed: ' . $e->getMessage(), 502);
}

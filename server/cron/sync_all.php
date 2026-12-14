<?php
/**
 * Фоновая синхронизация всех стримеров с таблицами.
 * Запуск на хостинге (cron, например каждые 10 минут):
 *   php /путь/к/сайту/server/cron/sync_all.php
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/../lib/app.php';

$results = [];
foreach (streamers_all() as $s) {
    if (empty($s['sheet_id'])) {
        continue;
    }
    try {
        $results[] = sync_streamer($s);
    } catch (Throwable $e) {
        $results[] = ['streamer' => $s['id'], 'error' => $e->getMessage()];
    }
}
echo json_encode($results, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT) . PHP_EOL;

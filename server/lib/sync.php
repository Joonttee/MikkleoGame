<?php
declare(strict_types=1);

/**
 * Синхронизация каталога стримера с его Google-таблицей.
 * Вызывается из cron/sync_all.php и из api/sync.php (только владелец).
 */

/** Гарантирует, что первая строка листа — это SHEET_COLUMNS. Пустой лист получает заголовок. */
function sync_ensure_header(string $sheetId, string $tab, array $values): array
{
    if ($values === []) {
        sheets_update_rows($sheetId, $tab, [1 => SHEET_COLUMNS]);
        return [SHEET_COLUMNS, []];
    }
    $header = array_map(static fn($c) => trim((string)$c), $values[0]);
    if (array_slice($header, 0, count(SHEET_COLUMNS)) !== SHEET_COLUMNS) {
        throw new RuntimeException('Sheet header mismatch. Ожидалось: ' . implode(', ', SHEET_COLUMNS));
    }
    return [$header, array_slice($values, 1)];
}

/**
 * Полный цикл синхронизации одного стримера.
 * Возвращает отчёт для логов и API.
 */
function sync_streamer(array $streamer): array
{
    $sheetId = (string)($streamer['sheet_id'] ?? '');
    $tab = (string)($streamer['sheet_tab'] ?? 'Games');
    if ($sheetId === '') {
        throw new RuntimeException('streamer has no sheet_id');
    }
    if (!preg_match('/^[A-Za-z0-9_\'" ]{1,50}$/', $tab)) {
        throw new RuntimeException('bad sheet_tab');
    }
    $id = (string)$streamer['id'];
    $now = now_iso();

    $values = sheets_read($sheetId, $tab);
    [$header, $dataRows] = sync_ensure_header($sheetId, $tab, $values);
    $sheetModified = sheets_modified_time($sheetId);

    $errors = [];
    $sheet = [];
    foreach (sheet_rows_parse($header, $dataRows) as $row) {
        try {
            $game = sheet_row_to_game($row);
        } catch (InvalidArgumentException $e) {
            $errors[] = ['row' => $row['_row'], 'error' => $e->getMessage()];
            continue;
        }
        $row['id'] = $game['id'];
        $sheet[$game['id']] = array_merge($game, ['_row' => $row['_row'], '_idMissing' => $row['_idMissing']]);
    }

    $state = store_read(sync_state_path($id));
    $snapshot = is_array($state['snapshot'] ?? null) ? $state['snapshot'] : [];

    // Читаем каталог под блокировкой, чтобы не потерять параллельные правки админки.
    $siteList = store_read(games_path($id));
    $site = [];
    foreach ($siteList as $g) {
        if (is_array($g) && isset($g['id'])) {
            $site[(string)$g['id']] = $g;
        }
    }

    $plan = sync_plan($site, $sheet, $snapshot, $sheetModified, $now);

    // 1) Сайт: применяем изменения из таблицы к актуальным данным под блокировкой.
    if ($plan['siteChanged'] !== []) {
        $changed = array_flip($plan['siteChanged']);
        store_update(games_path($id), static function (array $current) use ($plan, $changed): array {
            $byId = [];
            foreach ($current as $g) {
                if (is_array($g) && isset($g['id'])) {
                    $byId[(string)$g['id']] = $g;
                }
            }
            foreach (array_keys($changed) as $gid) {
                $byId[$gid] = $plan['site'][$gid];
            }
            return array_values($byId);
        });
    }

    // 2) Таблица: обновляем строки и дописываем новые.
    $updates = [];
    foreach ($plan['sheetWrites'] as $cells) {
        $rowNumber = (int)$cells['_row'];
        unset($cells['_row']);
        $updates[$rowNumber] = $cells;
    }
    sheets_update_rows($sheetId, $tab, $updates);
    sheets_append_rows($sheetId, $tab, $plan['sheetAppends']);

    // 3) Снимок и время синхронизации для следующего раза.
    store_write(sync_state_path($id), [
        'lastSyncAt' => $now,
        'snapshot' => $plan['snapshot'],
    ]);

    return [
        'streamer' => $id,
        'siteUpdatedFromSheet' => count($plan['siteChanged']),
        'sheetRowsUpdated' => count($updates),
        'sheetRowsAppended' => count($plan['sheetAppends']),
        'errors' => $errors,
        'at' => $now,
    ];
}

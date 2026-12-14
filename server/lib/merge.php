<?php
declare(strict_types=1);

/**
 * Чистая логика двусторонней синхронизации сайта и таблицы (без сети и файлов — её можно тестировать).
 *
 * Состояние «на момент последней синхронизации» (snapshot) хранится по каждой игре.
 * Так видно, что изменилось с прошлого раза и с какой стороны:
 *  - изменился только сайт  -> таблица обновляется с сайта;
 *  - изменилась только таблица -> сайт обновляется из таблицы;
 *  - изменилось обе стороны -> побеждает более поздняя правка (last-wins).
 *
 * Время правки на сайте известно (updatedAt). Таблица не хранит время по строкам,
 * поэтому для конфликта используется время изменения файла таблицы (Drive modifiedTime).
 * Это грубее, но для одного-двух человек, правящих таблицу, достаточно.
 *
 * Удаления не синхронизируются: строка, пропавшая из таблицы, будет восстановлена с сайта;
 * скрыть игру можно флагом hidden.
 */

/** Колонки таблицы в фиксированном порядке. */
const SHEET_COLUMNS = ['id', 'title', 'genre', 'platform', 'year', 'status', 'isMultiplayer', 'isCoop', 'hidden', 'updatedAt'];

/**
 * Разбирает значения таблицы: $header — первая строка, $rows — остальные.
 * Возвращает список строк с ключами колонок и служебными полями:
 *  _row — номер строки в таблице (1-based), _idMissing — id пустой и будет создан.
 */
function sheet_rows_parse(array $header, array $rows): array
{
    $out = [];
    foreach ($rows as $i => $cells) {
        $assoc = [];
        foreach ($header as $col => $name) {
            $assoc[(string)$name] = isset($cells[$col]) ? trim((string)$cells[$col]) : '';
        }
        if (implode('', array_map('strval', $assoc)) === '') {
            continue; // пустая строка
        }
        $assoc['_row'] = $i + 2; // +1 за заголовок, +1 потому что номера строк с 1
        $assoc['_idMissing'] = ($assoc['id'] ?? '') === '';
        $out[] = $assoc;
    }
    return $out;
}

/** Строка таблицы -> игра (без updatedAt). Бросает исключение при ошибке данных. */
function sheet_row_to_game(array $row): array
{
    $game = game_normalize([
        'id' => $row['id'] ?? '',
        'title' => $row['title'] ?? '',
        'genre' => $row['genre'] ?? '',
        'platform' => $row['platform'] ?? '',
        'year' => $row['year'] ?? '',
        'status' => $row['status'] ?? '',
        'isMultiplayer' => $row['isMultiplayer'] ?? '',
        'isCoop' => $row['isCoop'] ?? '',
        'hidden' => $row['hidden'] ?? '',
    ]);
    return $game;
}

/** Игра -> строка таблицы в порядке SHEET_COLUMNS. */
function sheet_row_from_game(array $game): array
{
    return [
        (string)$game['id'],
        (string)$game['title'],
        (string)($game['genre'] ?? ''),
        (string)($game['platform'] ?? ''),
        $game['year'] === null || $game['year'] === '' ? '' : (string)$game['year'],
        (string)($game['status'] ?? 'none'),
        !empty($game['isMultiplayer']) ? 'TRUE' : 'FALSE',
        !empty($game['isCoop']) ? 'TRUE' : 'FALSE',
        !empty($game['hidden']) ? 'TRUE' : 'FALSE',
        (string)($game['updatedAt'] ?? ''),
    ];
}

/**
 * Считает план синхронизации.
 *
 * @param array<string,array> $site      id => игра сайта (с updatedAt)
 * @param array<string,array> $sheet     id => строка таблицы (sheet_row_to_game + _row/_idMissing)
 * @param array<string,array> $snapshot  id => game_sync_fields на момент прошлой синхронизации
 * @param string $sheetModifiedAt        время последней правки таблицы (ISO 8601)
 * @param string $now                    текущее время (ISO 8601), проставляется в updatedAt изменений с таблицы
 * @return array{site: array, siteChanged: string[], sheetWrites: array, sheetAppends: array, snapshot: array}
 */
function sync_plan(array $site, array $sheet, array $snapshot, string $sheetModifiedAt, string $now): array
{
    $siteOut = $site;
    $sheetWrites = [];   // id => строка с _row (обновить на месте)
    $sheetAppends = [];  // список строк для добавления в конец
    $siteChanged = [];
    $sheetModTs = (int)strtotime($sheetModifiedAt);

    $ids = array_values(array_unique(array_merge(array_keys($site), array_keys($sheet))));
    foreach ($ids as $id) {
        $s = $site[$id] ?? null;
        $r = $sheet[$id] ?? null;
        $b = $snapshot[$id] ?? null;

        if ($s !== null && $r === null) {
            // Есть на сайте, нет в таблице -> дописываем в конец.
            $sheetAppends[] = sheet_row_from_game($s);
            continue;
        }
        if ($s === null && $r !== null) {
            // Есть в таблице, нет на сайте -> добавляем на сайт.
            $game = sheet_row_to_game($r);
            $game['updatedAt'] = $now;
            $siteOut[$game['id']] = $game;
            $siteChanged[] = $game['id'];
            continue;
        }

        // Есть в обоих местах.
        $sf = game_sync_fields($s);
        $rf = game_sync_fields(sheet_row_to_game($r));
        if ($sf === $rf) {
            if (!empty($r['_idMissing'])) {
                $sheetWrites[$id] = array_merge(['_row' => $r['_row']], sheet_row_from_game($s));
            }
            continue; // совпадают — ничего не делаем
        }

        $siteChangedSinceSync = $b === null || $sf !== $b;
        $sheetChangedSinceSync = $b === null || $rf !== $b;

        $takeSite = false;
        if ($siteChangedSinceSync && !$sheetChangedSinceSync) {
            $takeSite = false;
        } elseif (!$siteChangedSinceSync && $sheetChangedSinceSync) {
            $takeSite = true;
        } else {
            // Изменено с обеих сторон: более поздняя правка побеждает.
            // Если сайт новее таблицы — сайт побеждает (таблица перезаписывается с сайта),
            // иначе побеждает таблица.
            $siteTs = (int)strtotime((string)($s['updatedAt'] ?? ''));
            $takeSite = !($siteTs > $sheetModTs);
        }

        if ($takeSite) {
            $merged = sheet_row_to_game($r);
            $merged['updatedAt'] = $now;
            $siteOut[$id] = array_merge($s, $merged);
            $siteChanged[] = $id;
        } else {
            $sheetWrites[$id] = array_merge(['_row' => $r['_row']], sheet_row_from_game($s));
        }
    }

    $snapshotOut = [];
    foreach ($siteOut as $id => $g) {
        $snapshotOut[$id] = game_sync_fields($g);
    }

    return [
        'site' => $siteOut,
        'siteChanged' => array_values(array_unique($siteChanged)),
        'sheetWrites' => $sheetWrites,
        'sheetAppends' => $sheetAppends,
        'snapshot' => $snapshotOut,
    ];
}

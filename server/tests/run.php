<?php
/**
 * Тесты серверной логики. Запуск: php server/tests/run.php
 * Сеть не используется: проверяются токены, валидация, разбор таблицы,
 * план синхронизации, маршрутизация по хосту и защита от open redirect.
 */
declare(strict_types=1);

// Тестовый конфиг во временном файле, чтобы не трогать реальные секреты.
$cfgPath = sys_get_temp_dir() . '/strimpolka-test-config-' . getmypid() . '.php';
file_put_contents($cfgPath, "<?php return ['secret' => '" . str_repeat('a', 40) . "',"
    . " 'main_callback_url' => 'https://strimpolka.ru/api/auth_callback.php',"
    . " 'twitch' => ['client_id' => 'cid', 'client_secret' => 'csec'],"
    . " 'google_service_account' => '/nonexistent.json'];");
putenv('STRIMPOLKA_CONFIG=' . $cfgPath);

require __DIR__ . '/../lib/app.php';
register_shutdown_function(static function () use ($cfgPath) { @unlink($cfgPath); });

$passed = 0;
$failed = [];
function check(string $name, bool $cond, string $detail = ''): void
{
    global $passed, $failed;
    if ($cond) {
        $passed++;
    } else {
        $failed[] = $name . ($detail !== '' ? " ($detail)" : '');
    }
}
function throws(callable $fn, string $class = Throwable::class): bool
{
    try {
        $fn();
    } catch (Throwable $e) {
        return $e instanceof $class;
    }
    return false;
}

// ---------- токены ----------
$secret = str_repeat('k', 40);
$tok = token_sign(['s' => 'mikkleo', 'k' => 'session'], 60, $secret, 1000);
check('token: valid roundtrip', token_verify($tok, $secret, 1001)['s'] === 'mikkleo');
check('token: expired', token_verify($tok, $secret, 1000 + 61) === null);
check('token: wrong secret', token_verify($tok, str_repeat('z', 40), 1001) === null);
[$body, $sig] = explode('.', $tok);
$forged = b64url_encode(json_encode(['s' => 'lunar1ya', 'k' => 'session', 'exp' => 2000])) . '.' . $sig;
check('token: tampered payload rejected', token_verify($forged, $secret, 1001) === null);
check('token: garbage rejected', token_verify('abc', $secret) === null);
// ---------- валидация игры ----------
$g = game_normalize(['title' => ' Hades ', 'year' => '2020', 'status' => 'Пройдено', 'isCoop' => 'TRUE']);
check('game: title trimmed', $g['title'] === 'Hades');
check('game: year int', $g['year'] === 2020);
check('game: RU status alias', $g['status'] === 'completed');
check('game: TRUE -> bool', $g['isCoop'] === true && $g['isMultiplayer'] === false);
check('game: id generated', str_starts_with($g['id'], 'g') && strlen($g['id']) === 13);
check('game: id deterministic', $g['id'] === game_normalize(['title' => 'Hades', 'year' => 2020])['id']);
check('game: empty title rejected', throws(static fn() => game_normalize(['title' => '  ']), InvalidArgumentException::class));
check('game: bad status rejected', throws(static fn() => game_normalize(['title' => 'x', 'status' => 'lol']), InvalidArgumentException::class));
check('game: year out of range', throws(static fn() => game_normalize(['title' => 'x', 'year' => 1800]), InvalidArgumentException::class));
$upd = game_normalize(['status' => 'planned'], ['id' => 'lunar-001', 'title' => 'Constance', 'year' => 2025, 'image' => 'covers/lunar1ya/c.webp', 'status' => 'completed']);
check('game: partial update keeps fields', $upd['title'] === 'Constance' && $upd['image'] === 'covers/lunar1ya/c.webp' && $upd['status'] === 'planned' && $upd['id'] === 'lunar-001');

// ---------- строки таблицы ----------
$header = SHEET_COLUMNS;
$rows = sheet_rows_parse($header, [
    ['', 'Celeste', 'Платформер', 'Steam', '2018', 'in_progress', 'FALSE', 'TRUE', 'FALSE', ''],
    ['', '', '', '', '', '', '', '', '', ''],
    ['gx1', 'Dead Cells', 'Action', '', '2018', 'Брошено', 'да', '', '', ''],
]);
check('sheet: blank row skipped', count($rows) === 2);
check('sheet: row number is 1-based with header', $rows[0]['_row'] === 2 && $rows[1]['_row'] === 4);
check('sheet: missing id flagged', $rows[0]['_idMissing'] === true && $rows[1]['_idMissing'] === false);
$celeste = sheet_row_to_game($rows[0]);
check('sheet: row -> game', $celeste['title'] === 'Celeste' && $celeste['isCoop'] === true && $celeste['year'] === 2018);
check('sheet: status RU alias from sheet', sheet_row_to_game($rows[1])['status'] === 'dropped');
$line = sheet_row_from_game(['id' => 'x', 'title' => 'T', 'year' => null, 'status' => 'planned', 'isCoop' => true, 'updatedAt' => 'U']);
check('sheet: game -> row order', $line === ['x', 'T', '', '', '', 'planned', 'FALSE', 'TRUE', 'FALSE', 'U']);

// ---------- план синхронизации ----------
$NOW = '2026-12-13T10:00:00Z';
$SHEET_MOD_OLD = '2026-12-01T00:00:00Z';
$gameSite = fn(string $id, string $title, string $status, string $updatedAt, array $extra = []) =>
    array_merge(['id' => $id, 'title' => $title, 'genre' => '', 'platform' => '', 'year' => 2020, 'status' => $status,
        'isMultiplayer' => false, 'isCoop' => false, 'hidden' => false, 'updatedAt' => $updatedAt], $extra);
$rowSheet = fn(string $id, string $title, string $status, int $rowNo, bool $idMissing = false) =>
    array_merge(sheet_row_to_game(['id' => $id, 'title' => $title, 'status' => $status, 'year' => 2020]),
        ['_row' => $rowNo, '_idMissing' => $idMissing]);
$snapOf = static fn(array $games): array => array_map('game_sync_fields', $games);

// 1. Только на сайте -> дописать в таблицу
$p = sync_plan(['a' => $gameSite('a', 'A', 'planned', '2026-11-01T00:00:00Z')], [], [], $SHEET_MOD_OLD, $NOW);
check('plan: site-only appended to sheet', count($p['sheetAppends']) === 1 && $p['sheetAppends'][0][0] === 'a');
check('plan: site-only not changed on site', $p['siteChanged'] === []);

// 2. Только в таблице -> добавить на сайт с текущим временем
$p = sync_plan([], ['b' => $rowSheet('b', 'B', 'completed', 2)], [], $SHEET_MOD_OLD, $NOW);
check('plan: sheet-only added to site', isset($p['site']['b']) && $p['site']['b']['updatedAt'] === $NOW && $p['siteChanged'] === ['b']);

// 3. Есть в обоих, совпадают -> ничего
$s = $gameSite('c', 'C', 'planned', '2026-11-01T00:00:00Z');
$p = sync_plan(['c' => $s], ['c' => $rowSheet('c', 'C', 'planned', 3)], $snapOf(['c' => $s]), $SHEET_MOD_OLD, $NOW);
check('plan: equal -> no writes', $p['sheetWrites'] === [] && $p['siteChanged'] === [] && $p['sheetAppends'] === []);

// 4. Изменили только на сайте -> обновить таблицу
$before = $gameSite('d', 'D', 'planned', '2026-11-01T00:00:00Z');
$after = $gameSite('d', 'D', 'completed', '2026-12-12T00:00:00Z');
$p = sync_plan(['d' => $after], ['d' => $rowSheet('d', 'D', 'planned', 4)], $snapOf(['d' => $before]), $SHEET_MOD_OLD, $NOW);
check('plan: site changed -> sheet row updated', isset($p['sheetWrites']['d']) && $p['sheetWrites']['d']['_row'] === 4 && $p['sheetWrites']['d'][5] === 'completed');
check('plan: site changed -> site untouched', $p['siteChanged'] === []);

// 5. Изменили только в таблице -> обновить сайт
$p = sync_plan(['e' => $gameSite('e', 'E', 'planned', '2026-11-01T00:00:00Z')], ['e' => $rowSheet('e', 'E', 'dropped', 5)],
    $snapOf(['e' => $gameSite('e', 'E', 'planned', '2026-11-01T00:00:00Z')]), $SHEET_MOD_OLD, $NOW);
check('plan: sheet changed -> site updated', $p['site']['e']['status'] === 'dropped' && $p['site']['e']['updatedAt'] === $NOW);
check('plan: sheet changed -> no sheet writes', $p['sheetWrites'] === []);

// 6. Изменили с обеих сторон: сайт позже таблицы -> побеждает сайт
$base = $gameSite('f', 'F', 'planned', '2026-11-01T00:00:00Z');
$siteNew = $gameSite('f', 'F', 'completed', '2026-12-12T12:00:00Z');
$p = sync_plan(['f' => $siteNew], ['f' => $rowSheet('f', 'F', 'dropped', 6)], $snapOf(['f' => $base]), '2026-12-05T00:00:00Z', $NOW);
check('plan: conflict site newer wins', $p['sheetWrites']['f'][5] === 'completed' && $p['siteChanged'] === []);

// 7. Изменили с обеих сторон: таблица позже сайта -> побеждает таблица
$siteOld = $gameSite('g', 'G', 'completed', '2026-12-01T00:00:00Z');
$p = sync_plan(['g' => $siteOld], ['g' => $rowSheet('g', 'G', 'dropped', 7)], $snapOf(['g' => $gameSite('g', 'G', 'planned', '2026-11-01T00:00:00Z')]), '2026-12-10T00:00:00Z', $NOW);
check('plan: conflict sheet newer wins', $p['site']['g']['status'] === 'dropped' && $p['siteChanged'] === ['g']);

// 8. Строка без id -> id записывается обратно в таблицу
$p = sync_plan(['h' => $gameSite('h', 'Hollow', 'planned', '2026-11-01T00:00:00Z')], ['h' => $rowSheet('h', 'Hollow', 'planned', 8, true)],
    $snapOf(['h' => $gameSite('h', 'Hollow', 'planned', '2026-11-01T00:00:00Z')]), $SHEET_MOD_OLD, $NOW);
check('plan: missing id written back', isset($p['sheetWrites']['h']) && $p['sheetWrites']['h']['_row'] === 8);

// 9. Snapshot содержит все игры сайта после синхронизации
check('plan: snapshot covers site', array_keys($p['snapshot']) === ['h']);

// ---------- маршрутизация стримеров ----------
$mik = streamer_by_host('mikkleo.strimpolka.ru');
$lun = streamer_by_host('LUNAR1YA.strimpolka.ru');
check('registry: mikkleo by host', $mik !== null && $mik['id'] === 'mikkleo');
check('registry: lunar1ya by host (case-insensitive)', $lun !== null && $lun['id'] === 'lunar1ya');
check('registry: unknown host', streamer_by_host('evil.example.com') === null);
check('registry: bad id rejected', streamer_by_id('../etc') === null);
check('registry: games path safe', throws(static fn() => games_path('../../x'), InvalidArgumentException::class));
check('registry: games path ok', str_ends_with(games_path('lunar1ya'), '/data/lunar1ya/games.json'));

// ---------- state входа и защита от open redirect ----------
$state = token_sign(['s' => 'lunar1ya', 'h' => 'lunar1ya.strimpolka.ru', 'n' => 'x'], 600);
check('state: valid for registered host', auth_parse_state($state)['id'] === 'lunar1ya');
$evil = token_sign(['s' => 'lunar1ya', 'h' => 'evil.example.com', 'n' => 'x'], 600);
check('state: foreign host rejected (open redirect)', auth_parse_state($evil) === null);
$expired = token_sign(['s' => 'lunar1ya', 'h' => 'lunar1ya.strimpolka.ru'], -1);
check('state: expired rejected', auth_parse_state($expired) === null);

// ---------- билет и сессия владельца ----------
$owner = ['id' => 'lunar1ya', 'host' => 'lunar1ya.strimpolka.ru', 'twitch_id' => '12345'];
$ticket = auth_ticket($owner, '12345');
check('ticket: valid for owner', auth_verify_ticket($ticket, $owner) !== null);
check('ticket: wrong twitch id', auth_verify_ticket($ticket, array_merge($owner, ['twitch_id' => '999'])) === null);
check('ticket: wrong streamer', auth_verify_ticket($ticket, array_merge($owner, ['id' => 'mikkleo'])) === null);
check('ticket: session token is not a ticket', auth_verify_ticket(auth_session_token($owner), $owner) === null);

// ---------- хранилище ----------
$tmpDir = sys_get_temp_dir() . '/strimpolka-store-' . getmypid();
$file = $tmpDir . '/games.json';
store_write($file, [['id' => 'a']]);
store_update($file, static fn(array $d) => array_merge($d, [['id' => 'b']]));
check('store: update persisted', count(store_read($file)) === 2);
check('store: missing file -> empty', store_read($tmpDir . '/none.json') === []);
@unlink($file);
@unlink($file . '.lock');
@rmdir($tmpDir);

echo "passed: $passed, failed: " . count($failed) . PHP_EOL;
foreach ($failed as $f) {
    echo "FAIL: $f" . PHP_EOL;
}
exit($failed === [] ? 0 : 1);

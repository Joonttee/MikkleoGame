<?php
/**
 * Создать или изменить игру. Только владелец.
 * Тело: JSON с полями игры. Если передан id существующей игры — она обновляется,
 * иначе создаётся новая. Поля, которых нет в теле, сохраняются.
 */
require __DIR__ . '/../server/lib/app.php';

require_method('POST');
if (!isset($_SERVER['HTTP_X_REQUESTED_WITH'])) {
    json_error('Missing X-Requested-With header', 400);
}
$streamer = auth_require_owner();
$in = request_json();

$saved = null;
try {
    store_update(games_path($streamer['id']), static function (array $list) use ($in, &$saved): array {
        $list = array_values(array_filter($list, 'is_array'));
        $existing = null;
        $id = trim((string)($in['id'] ?? ''));
        foreach ($list as $i => $g) {
            if (is_array($g) && $id !== '' && (string)($g['id'] ?? '') === $id) {
                $existing = $g;
                $list[$i] = null; // позиция заменится ниже
            }
        }
        $game = game_normalize($in, $existing);
        $game['updatedAt'] = now_iso();
        $saved = $game;

        $out = [];
        $replaced = false;
        foreach ($list as $g) {
            if ($g === null) {
                if (!$replaced) {
                    $out[] = $game;
                    $replaced = true;
                }
                continue;
            }
            $out[] = $g;
        }
        if (!$replaced) {
            $out[] = $game;
        }
        return $out;
    });
} catch (InvalidArgumentException $e) {
    json_error($e->getMessage(), 400);
}

json_out(['game' => $saved]);

<?php
/**
 * Единый адрес возврата от Twitch (main_callback_url).
 * Проверяет владельца и отправляет его на поддомен стримера с одноразовым билетом.
 */
require __DIR__ . '/../server/lib/app.php';

require_method('GET');

function callback_fail(string $text, int $code): void
{
    http_response_code($code);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!DOCTYPE html><meta charset="utf-8"><title>Вход</title><p>' . htmlspecialchars($text, ENT_QUOTES, 'UTF-8') . '</p>';
    exit;
}

if (isset($_GET['error'])) {
    callback_fail('Вход отменён.', 400);
}
$code = (string)($_GET['code'] ?? '');
$state = (string)($_GET['state'] ?? '');
if ($code === '' || $state === '') {
    callback_fail('Некорректный запрос.', 400);
}

$streamer = auth_parse_state($state);
if ($streamer === null) {
    callback_fail('Ссылка входа устарела или повреждена. Попробуйте ещё раз.', 400);
}

$twitchId = twitch_user_id_from_code($code);
$ownerId = (string)($streamer['twitch_id'] ?? '');
if ($twitchId === null || $ownerId === '' || !hash_equals($ownerId, $twitchId)) {
    callback_fail('Этот аккаунт Twitch не является владельцем страницы.', 403);
}

$ticket = auth_ticket($streamer, $twitchId);
header('Location: https://' . $streamer['host'] . '/api/auth_accept.php?ticket=' . rawurlencode($ticket), true, 302);
exit;

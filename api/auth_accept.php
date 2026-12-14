<?php
/** На поддомене стримера: проверяет билет и ставит cookie сессии владельца. */
require __DIR__ . '/../server/lib/app.php';

require_method('GET');
$streamer = streamer_by_host(request_host());
if ($streamer === null) {
    json_error('Unknown streamer', 404);
}
$ticket = (string)($_GET['ticket'] ?? '');
if ($ticket === '' || auth_verify_ticket($ticket, $streamer) === null) {
    json_error('Ticket invalid or expired', 403);
}
auth_set_session_cookie(auth_session_token($streamer), AUTH_SESSION_TTL);
header('Location: /', true, 303);
exit;

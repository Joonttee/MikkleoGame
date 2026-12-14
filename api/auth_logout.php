<?php
/** Выход. POST с заголовком X-Requested-With (такой запрос с чужого сайта не пройдёт). */
require __DIR__ . '/../server/lib/app.php';

require_method('POST');
if (!isset($_SERVER['HTTP_X_REQUESTED_WITH'])) {
    json_error('Missing X-Requested-With header', 400);
}
auth_clear_session_cookie();
json_out(['ok' => true]);

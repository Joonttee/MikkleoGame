<?php
declare(strict_types=1);

/**
 * Вход владельца через Twitch (OAuth 2.0, серверная схема).
 *
 * Поток:
 *  1. Владелец нажимает «Войти» на своём поддомене -> api/auth_login.php
 *     -> редирект на Twitch с подписанным state (стример, поддомен, nonce).
 *  2. Twitch возвращает code на ОДИН фиксированный адрес (main_callback_url),
 *     потому что Twitch не принимает wildcard-адреса. api/auth_callback.php
 *     проверяет state, меняет code на токен и узнаёт Twitch ID пользователя.
 *  3. Если Twitch ID совпадает с twitch_id стримера в реестре, выдаётся
 *     короткий одноразовый билет и владелец перенаправляется на свой поддомен.
 *  4. api/auth_accept.php на поддомене проверяет билет и ставит cookie сессии.
 *
 * Сессия — подписанный токен в cookie (без хранилища на сервере).
 * Зрители входа не делают и видят только публичный каталог.
 */

const AUTH_COOKIE = 'sm_session';
const AUTH_SESSION_TTL = 2592000; // 30 дней
const AUTH_STATE_TTL = 600;       // 10 минут на вход
const AUTH_TICKET_TTL = 60;       // билет на переход между поддоменами

/** Текущий стример по Host и проверенная сессия владельца, либо null. */
function auth_session_for(array $streamer): ?array
{
    $raw = $_COOKIE[AUTH_COOKIE] ?? '';
    if (!is_string($raw) || $raw === '') {
        return null;
    }
    $payload = token_verify($raw);
    if ($payload === null) {
        return null;
    }
    // Сессия действует только на своём стримере и только пока Twitch ID совпадает с реестром.
    $ownerId = (string)($streamer['twitch_id'] ?? '');
    if ($ownerId === '' || ($payload['k'] ?? null) !== 'session'
        || ($payload['s'] ?? null) !== $streamer['id'] || ($payload['t'] ?? null) !== $ownerId) {
        return null;
    }
    return $payload;
}

/** Для API записи: вернёт стримера или завершит запрос ошибкой 401/403. */
function auth_require_owner(): array
{
    $streamer = streamer_by_host(request_host());
    if ($streamer === null) {
        json_error('Unknown streamer host', 404);
    }
    if (auth_session_for($streamer) === null) {
        json_error('Not authorized', 401);
    }
    return $streamer;
}

function auth_set_session_cookie(string $value, int $ttl): void
{
    setcookie(AUTH_COOKIE, $value, [
        'expires' => time() + $ttl,
        'path' => '/',
        'secure' => true,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

function auth_clear_session_cookie(): void
{
    setcookie(AUTH_COOKIE, '', [
        'expires' => time() - 3600,
        'path' => '/',
        'secure' => true,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

function auth_callback_url(): string
{
    $url = (string)(app_config()['main_callback_url'] ?? '');
    if (!preg_match('#^https://#', $url)) {
        throw new RuntimeException('config: main_callback_url must be https');
    }
    return $url;
}

/** Адрес Twitch для входа. Параметр state подписан и содержит стримера. */
function auth_authorize_url(array $streamer, string $host): string
{
    $clientId = (string)(app_config()['twitch']['client_id'] ?? '');
    if ($clientId === '') {
        throw new RuntimeException('config: twitch.client_id is empty');
    }
    $state = token_sign([
        's' => $streamer['id'],
        'h' => $host,
        'n' => bin2hex(random_bytes(12)),
    ], AUTH_STATE_TTL);
    return 'https://id.twitch.tv/oauth2/authorize?' . http_build_query([
        'client_id' => $clientId,
        'redirect_uri' => auth_callback_url(),
        'response_type' => 'code',
        'state' => $state,
        'force_verify' => 'true',
    ]);
}

/** Проверяет state из callback. Возвращает данные стримера и его поддомен. */
function auth_parse_state(string $state): ?array
{
    $payload = token_verify($state);
    if ($payload === null || !isset($payload['s'], $payload['h'])) {
        return null;
    }
    $streamer = streamer_by_id((string)$payload['s']);
    // Возвращаем пользователя только на зарегистрированный поддомен стримера (защита от open redirect).
    if ($streamer === null || strtolower((string)$streamer['host']) !== strtolower((string)$payload['h'])) {
        return null;
    }
    return $streamer;
}

/** Меняет code на токен и возвращает Twitch ID пользователя, либо null. */
function twitch_user_id_from_code(string $code): ?string
{
    $cfg = app_config()['twitch'] ?? [];
    $clientId = (string)($cfg['client_id'] ?? '');
    $clientSecret = (string)($cfg['client_secret'] ?? '');
    if ($clientId === '' || $clientSecret === '') {
        throw new RuntimeException('config: twitch client credentials are empty');
    }

    [$tokenStatus, $tok] = http_request('POST', 'https://id.twitch.tv/oauth2/token', [
        'Content-Type: application/x-www-form-urlencoded',
    ], http_build_query([
        'client_id' => $clientId,
        'client_secret' => $clientSecret,
        'code' => $code,
        'grant_type' => 'authorization_code',
        'redirect_uri' => auth_callback_url(),
    ]));
    $accessToken = $tok['access_token'] ?? null;
    if ($tokenStatus !== 200 || !is_string($accessToken)) {
        return null;
    }

    [$code2, $users] = http_request('GET', 'https://api.twitch.tv/helix/users', [
        'Authorization: Bearer ' . $accessToken,
        'Client-Id: ' . $clientId,
    ]);
    $id = $users['data'][0]['id'] ?? null;
    if ($code2 !== 200 || !is_string($id) || $id === '') {
        return null;
    }
    return $id;
}

/** Билет для перехода с callback-домена на поддомен стримера. */
function auth_ticket(array $streamer, string $twitchId): string
{
    return token_sign(['s' => $streamer['id'], 't' => $twitchId, 'k' => 'ticket'], AUTH_TICKET_TTL);
}

/** Проверяет билет и возвращает payload сессии, либо null. */
function auth_verify_ticket(string $ticket, array $streamer): ?array
{
    $payload = token_verify($ticket);
    if ($payload === null || ($payload['k'] ?? null) !== 'ticket') {
        return null;
    }
    if (($payload['s'] ?? null) !== $streamer['id'] || (string)($payload['t'] ?? '') !== (string)($streamer['twitch_id'] ?? '')) {
        return null;
    }
    return $payload;
}

/** Значение cookie сессии для стримера и Twitch ID владельца. */
function auth_session_token(array $streamer): string
{
    return token_sign(['s' => $streamer['id'], 't' => (string)$streamer['twitch_id'], 'k' => 'session'], AUTH_SESSION_TTL);
}

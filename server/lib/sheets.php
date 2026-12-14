<?php
declare(strict_types=1);

/**
 * Клиент Google Sheets / Drive через сервисный аккаунт.
 * Ключ сервисного аккаунта лежит на сервере вне публичной папки (путь в config.php).
 * В браузер ничего из этого не попадает.
 */

const GOOGLE_SCOPES = 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.metadata.readonly';

function google_access_token(): string
{
    static $cache = null; // ['token' => string, 'exp' => int]
    if ($cache !== null && $cache['exp'] > time() + 60) {
        return $cache['token'];
    }
    $path = (string)(app_config()['google_service_account'] ?? '');
    if ($path === '' || !is_file($path)) {
        throw new RuntimeException('config: google_service_account file not found');
    }
    $key = json_decode((string)file_get_contents($path), true);
    if (!is_array($key) || empty($key['client_email']) || empty($key['private_key'])) {
        throw new RuntimeException('Bad service account JSON');
    }

    $now = time();
    $header = b64url_encode(json_encode(['alg' => 'RS256', 'typ' => 'JWT']));
    $claims = b64url_encode(json_encode([
        'iss' => $key['client_email'],
        'scope' => GOOGLE_SCOPES,
        'aud' => 'https://oauth2.googleapis.com/token',
        'iat' => $now,
        'exp' => $now + 3600,
    ]));
    $signingInput = $header . '.' . $claims;
    $signature = '';
    if (!openssl_sign($signingInput, $signature, $key['private_key'], OPENSSL_ALGO_SHA256)) {
        throw new RuntimeException('Cannot sign JWT');
    }
    $assertion = $signingInput . '.' . b64url_encode($signature);

    [$status, $body] = http_request('POST', 'https://oauth2.googleapis.com/token', [
        'Content-Type: application/x-www-form-urlencoded',
    ], http_build_query([
        'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        'assertion' => $assertion,
    ]));
    if ($status !== 200 || empty($body['access_token'])) {
        throw new RuntimeException('Google token error: HTTP ' . $status);
    }
    $cache = ['token' => (string)$body['access_token'], 'exp' => $now + (int)($body['expires_in'] ?? 3600)];
    return $cache['token'];
}

/** Вызов Google API с проверкой статуса. */
function google_api(string $method, string $url, ?array $json = null): array
{
    $headers = ['Authorization: Bearer ' . google_access_token()];
    $body = null;
    if ($json !== null) {
        $headers[] = 'Content-Type: application/json';
        $body = json_encode($json, JSON_UNESCAPED_UNICODE);
    }
    [$status, $data] = http_request($method, $url, $headers, $body);
    if ($status < 200 || $status >= 300) {
        throw new RuntimeException("Google API $method failed: HTTP $status");
    }
    return $data;
}

function sheets_values_url(string $sheetId, string $range): string
{
    return 'https://sheets.googleapis.com/v4/spreadsheets/' . rawurlencode($sheetId)
        . '/values/' . rawurlencode($range);
}

/** Все значения листа (с заголовком). */
function sheets_read(string $sheetId, string $tab): array
{
    $data = google_api('GET', sheets_values_url($sheetId, "'$tab'!A1:J5000"));
    return is_array($data['values'] ?? null) ? $data['values'] : [];
}

/** Время последней правки файла таблицы (Drive). */
function sheets_modified_time(string $sheetId): string
{
    $data = google_api('GET', 'https://www.googleapis.com/drive/v3/files/' . rawurlencode($sheetId) . '?fields=modifiedTime');
    return (string)($data['modifiedTime'] ?? '');
}

/** Записывает строки в нужные номера строк. $updates: [rowNumber => cells]. */
function sheets_update_rows(string $sheetId, string $tab, array $updates): void
{
    if ($updates === []) {
        return;
    }
    $data = [];
    foreach ($updates as $rowNumber => $cells) {
        $data[] = [
            'range' => "'$tab'!A$rowNumber:J$rowNumber",
            'values' => [array_values($cells)],
        ];
    }
    google_api('POST', 'https://sheets.googleapis.com/v4/spreadsheets/' . rawurlencode($sheetId) . '/values:batchUpdate', [
        'valueInputOption' => 'RAW',
        'data' => $data,
    ]);
}

/** Дописывает строки в конец листа. */
function sheets_append_rows(string $sheetId, string $tab, array $rows): void
{
    if ($rows === []) {
        return;
    }
    $url = sheets_values_url($sheetId, "'$tab'!A1:J1") . ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS';
    google_api('POST', $url, ['values' => array_values($rows)]);
}

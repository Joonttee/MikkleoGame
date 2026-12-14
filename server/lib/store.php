<?php
declare(strict_types=1);

/** Чтение JSON-файла. Отсутствующий файл = пустой массив. */
function store_read(string $path): array
{
    if (!is_file($path)) {
        return [];
    }
    $raw = file_get_contents($path);
    $data = json_decode($raw === false ? '' : $raw, true);
    return is_array($data) ? $data : [];
}

/**
 * Атомарная запись: пишем во временный файл и переименовываем.
 * Читатели никогда не увидят наполовину записанный JSON.
 */
function store_write(string $path, array $data): void
{
    $dir = dirname($path);
    if (!is_dir($dir) && !mkdir($dir, 0775, true) && !is_dir($dir)) {
        throw new RuntimeException("Cannot create directory: $dir");
    }
    $json = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($json === false) {
        throw new RuntimeException('Cannot encode JSON');
    }
    $tmp = $path . '.' . bin2hex(random_bytes(6)) . '.tmp';
    if (file_put_contents($tmp, $json . "\n") === false || !rename($tmp, $path)) {
        @unlink($tmp);
        throw new RuntimeException("Cannot write: $path");
    }
}

/**
 * Атомарное чтение-изменение-запись под эксклюзивной блокировкой.
 * $fn получает текущие данные и возвращает новые.
 */
function store_update(string $path, callable $fn): array
{
    $dir = dirname($path);
    if (!is_dir($dir) && !mkdir($dir, 0775, true) && !is_dir($dir)) {
        throw new RuntimeException("Cannot create directory: $dir");
    }
    $lock = fopen($path . '.lock', 'c');
    if ($lock === false) {
        throw new RuntimeException('Cannot open lock file');
    }
    try {
        flock($lock, LOCK_EX);
        $data = store_read($path);
        $new = $fn($data);
        store_write($path, $new);
        return $new;
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

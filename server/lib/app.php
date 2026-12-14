<?php
declare(strict_types=1);

/** Подключает все серверные библиотеки. Точки входа в api/ и cron/ подключают только этот файл. */
require_once __DIR__ . '/bootstrap.php';
require_once __DIR__ . '/store.php';
require_once __DIR__ . '/streamers.php';
require_once __DIR__ . '/game.php';
require_once __DIR__ . '/token.php';
require_once __DIR__ . '/http.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/merge.php';
require_once __DIR__ . '/sheets.php';
require_once __DIR__ . '/sync.php';

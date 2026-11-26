const changelog = [
  {
    version: '0.4.3',
    changes: [
      ['Фикс BattlEye восстанавливает проверенные файлы DayZ перед запуском.',
        'BattlEye repair restores verified DayZ files before launch.',
        'Відновлення BattlEye відновлює перевірені файли DayZ перед запуском.'],
    ],
  },
  {
    version: '0.4.2',
    changes: [
      ['Кнопка «Закрыть DayZ» останавливает игру и отменяет ожидающий запуск.',
        'Close DayZ stops the game and cancels a pending launch.',
        'Кнопка «Закрити DayZ» зупиняє гру й скасовує запуск, який ще триває.'],
      ['Журнал показывает этапы без названия сервера и закрывается по клику вне него.',
        'The launch log shows stages without server names and closes when clicked outside.',
        'Журнал показує етапи без назви сервера й закривається після натискання поза ним.'],
      ['Безрамочное окно подгоняется после того, как DayZ начинает отвечать.',
        'Borderless resizing waits for a responsive DayZ window.',
        'Безрамкове вікно підлаштовується, коли DayZ починає відповідати.'],
      ['Компактный прицел dayz с тонкими короткими штрихами.',
        'Compact dayz crosshair with short, thin arms.',
        'Компактний приціл dayz із короткими тонкими штрихами.'],
    ],
  },
  {
    version: '0.4.1',
    changes: [
      ['После сохранения окно настроек остаётся открытым.',
        'The settings window stays open after saving.',
        'Вікно налаштувань залишається відкритим після збереження.'],
    ],
  },
  {
    version: '0.4.0',
    changes: [
      ['Редактор прицела и простой оверлей для активного окна DayZ.',
        'Crosshair editor and desktop overlay for the active DayZ window.',
        'Редактор прицілу й оверлей для активного вікна DayZ.'],
      ['Переопределение режима вывода и разрешения DayZ из списка Windows.',
        'Override DayZ display mode and resolution using the Windows mode list.',
        'Перевизначення режиму відображення й роздільної здатності DayZ зі списку Windows.'],
    ],
  },
  {
    version: '0.3.10',
    changes: [
      ['Значки и флаги в верхней панели выровнены по подписям.',
        'Title bar icons and flags align with their labels.',
        'Значки й прапорці у верхній панелі вирівняно за підписами.'],
    ],
  },
  {
    version: '0.3.9',
    changes: [
      ['Повторный запуск открывает уже работающее окно FDZL.',
        'Starting FDZL again brings the existing window to the foreground.',
        'Повторний запуск відкриває вже активне вікно FDZL.'],
      ['Галочки в настройках выровнены по первой строке текста.',
        'Settings checkboxes align with the first line of each label.',
        'Прапорці в налаштуваннях вирівняно за першим рядком підпису.'],
    ],
  },
  {
    version: '0.3.8',
    changes: [
      ['Настройки Q/E и сглаживания мыши перенесены в общий список галочек.',
        'Q/E and mouse smoothing are now in the main checkbox grid.',
        'Налаштування Q/E та згладжування миші перенесено до загального списку прапорців.'],
    ],
  },
  {
    version: '0.3.7',
    changes: [
      ['Настройки читают профиль DayZ и позволяют переключать наклоны на Q/E и сглаживание мыши.',
        'Settings read the DayZ profile and can switch Q/E leaning and mouse smoothing.',
        'Налаштування читають профіль DayZ і дають змогу перемикати нахили на Q/E та згладжування миші.'],
    ],
  },
  {
    version: '0.3.6',
    changes: [
      ['Выравнивание панели модов и более плавная прокрутка при загрузке серверов.',
        'Aligned mod controls and smoother scrolling while the server list loads.',
        'Вирівняно кнопки модів і покращено плавність прокручування під час завантаження серверів.'],
    ],
  },
  {
    version: '0.3.5',
    changes: [
      ['Фильтры выровнены, действия с модами сгруппированы, добавлен выбор всех установленных модов.',
        'Filters align with their labels, mod actions are grouped, and all installed mods can be selected together.',
        'Фільтри вирівняно, дії з модами згруповано й додано вибір усіх установлених модів.'],
    ],
  },
  {
    version: '0.3.4',
    changes: [
      ['Три действия для прямого подключения, запуск без модов и журнал с проверкой процесса DayZ.',
        'Three direct connection actions, vanilla launch and a log that tracks the DayZ process.',
        'Три дії прямого підключення, запуск без модів і журнал із перевіркою процесу DayZ.'],
      ['Моды сервера раскрыты по умолчанию. Выбранные моды вверху списка, обновить все можно из вкладки «Моды».',
        'Server mods open by default. Selected mods move to the top, and all mods can be updated from the Mods tab.',
        'Моди сервера розгорнуті за замовчуванням. Вибрані моди вгорі, усі моди можна оновити з вкладки «Моди».'],
      ['После запуска с модами сервера они автоматически отмечаются во вкладке «Моды».',
        'Launching with server mods automatically selects them in the Mods tab.',
        'Після запуску з модами сервера вони автоматично позначаються у вкладці «Моди».'],
      ['В таблице видна очередь сервера. Моды открываются в Workshop, показывают ход загрузки и поддерживают массовую отписку.',
        'The server table shows queue size. Mods open in Workshop, show download progress, and support bulk unsubscribe.',
        'У таблиці видно чергу сервера. Моди відкриваються у Workshop, показують перебіг завантаження й підтримують масову відписку.'],
      ['Автоматический замер пинга начинается после загрузки каталога и проверяет до трёх серверов одновременно.',
        'Automatic ping checks start after the catalog loads and check up to three servers at a time.',
        'Автоматичне вимірювання пінгу починається після завантаження каталогу й перевіряє до трьох серверів одночасно.'],
    ],
  },
  {
    version: '0.3.3',
    changes: [
      ['Пинг отображается после прямого UDP-ответа. Дата и карта выровнены по заголовкам.',
        'Latency is displayed after a direct UDP response. Date and map values align with their headers.',
        'Пінг відображається після прямої відповіді UDP. Дата й карта вирівняні за заголовками.'],
    ],
  },
  {
    version: '0.3.2',
    changes: [
      ['FDZL запускает Steam, если клиент закрыт.',
        'FDZL starts Steam if the client is closed.',
        'FDZL запускає Steam, якщо клієнт закрито.'],
      ['При подключении карточка закрывается, а ход запуска отображается внизу.',
        'Joining closes the server panel and shows launch progress in the footer.',
        'Під час підключення панель сервера закривається, а хід запуску відображається внизу.'],
      ['Раздельные вкладки серверов, сохранение фильтров и прямой UDP-пинг.',
        'Separate server tabs, saved filters and direct UDP latency.',
        'Окремі вкладки серверів, збереження фільтрів і прямий UDP-пінг.'],
      ['Имя Survivor по умолчанию, эмодзи в поле ввода и запуск с модами, отмеченными во вкладке «Моды».',
        'Default Survivor name, inline emoji and joining with the mods checked in the Mods tab.',
        'Ім’я Survivor за замовчуванням, емодзі в полі вводу та підключення з модами, вибраними у вкладці «Моди».'],
    ],
  },
  {
    version: '0.3.1',
    changes: [
      ['Прокрутка переиспользует строки, чтобы успевать за мониторами с высокой частотой обновления.',
        'Scrolling reuses rows to keep up with high-refresh displays.',
        'Під час прокручування рядки використовуються повторно для дисплеїв із високою частотою оновлення.'],
      ['Локальная библиотека Workshop показывает размеры модов из файлов Steam, когда Steamworks недоступен.',
        'Local Workshop mod sizes come from Steam files when Steamworks is unavailable.',
        'Розмір локальних модів Workshop береться з файлів Steam, коли Steamworks недоступний.'],
    ],
  },
  {
    version: '0.3.0',
    changes: [
      ['Флаги стран, порядок по онлайну в России, живой пинг видимых строк и ровная сетка.',
        'Country flags, Russian servers by population, live pings for visible rows and an aligned grid.',
        'Прапори країн, російські сервери за онлайном, живий пінг видимих рядків і вирівняна сітка.'],
      ['Скачивание известных модов с закрытых серверов, прямое подключение и запуск с выбранными модами.',
        'Download known mods for offline servers, connect directly and launch with selected mods.',
        'Завантаження відомих модів для вимкнених серверів, пряме підключення та запуск із вибраними модами.'],
      ['Параметры запуска, эмодзи в нике, проверка новых версий и установщик Windows.',
        'Launch settings, emoji in player names, update checks and a Windows installer.',
        'Параметри запуску, емодзі в імені гравця, перевірка оновлень та інсталятор Windows.'],
    ],
  },
  {
    version: '0.2.1',
    changes: [
      ['Обновлены иконки и флаги языков. В строках серверов видны количество и названия модов.',
        'Updated icons and language flags. Server rows show mod counts and names.',
        'Оновлено іконки та прапори мов. У рядках серверів видно кількість і назви модів.'],
    ],
  },
  {
    version: '0.2.0',
    changes: [
      ['Добавлены русский, английский и украинский, вкладка Workshop и фильтрация клонов.',
        'Added Russian, English and Ukrainian, the Workshop tab and clone filtering.',
        'Додано російську, англійську й українську, вкладку Workshop і фільтрацію клонів.'],
    ],
  },
  {
    version: '0.1.0',
    changes: [
      ['Первый каталог Steamworks, избранное, установка модов и запуск DayZ.',
        'Initial Steamworks list, favorites, mod installation and DayZ launch.',
        'Перший каталог Steamworks, обране, встановлення модів і запуск DayZ.'],
    ],
  },
];

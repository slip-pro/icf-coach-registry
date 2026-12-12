/**
 * ============================================================
 * Coach Registry — Google Apps Script
 * ============================================================
 * ИНСТРУКЦИЯ: Скопируйте ВЕСЬ этот файл и вставьте в Apps Script.
 * Удалите ВСЁ старое содержимое перед вставкой.
 * После вставки: Deploy → Manage deployments → ✏️ → New version → Deploy
 *
 * НАСТРОЙКИ: Создайте лист "Settings" в Google Sheet:
 *   A1: Key              B1: Value
 *   A2: SENDER_NAME      B2: ICF Cyprus
 *   A3: ADMIN_EMAIL      B3: admin@example.com
 *   A4: SITE_URL         B4: https://coaches.icf-cyprus.com
 *   A5: EDIT_PAGE        B5: /src/edit.html
 *   A6: DRIVE_FOLDER     B6: https://drive.google.com/drive/folders/XXXXX
 *   A7: REGISTRY_NAME    B7: ICF Cyprus Coach Registry
 *   A8: BRAND_NAME       B8: ICF Cyprus
 *   A9: COLOR_PRIMARY    B9: #212251
 *  A10: COLOR_SECONDARY B10: #2b379b
 *  A11: COLOR_ACCENT    B11: #efcb30
 *  A12: COLOR_SURFACE   B12: #f8f0e4
 *  A13: FONT_HEADING    B13: Nunito
 *  A14: FONT_BODY       B14: Plus Jakarta Sans
 *  A15: LOCATION        B15: Cyprus
 *  A16: COUNTRY_CODE    B16: +357
 *  A17: SHEET_URL       B17: https://docs.google.com/spreadsheets/d/XXXXX/edit
 *  A18: LOGO_URL        B18: https://drive.google.com/thumbnail?id=XXXXX&sz=w200
 *
 * НЕОБЯЗАТЕЛЬНО — папки под каждый вид картинок. Любая незаполненная
 * означает «класть туда же, куда и раньше», то есть в DRIVE_FOLDER:
 *   DRIVE_FOLDER_COACHES           фото коучей
 *   DRIVE_FOLDER_EVENT_COVERS      обложки событий
 *   DRIVE_FOLDER_EVENT_GALLERIES   фото с событий
 *   DRIVE_FOLDER_PARTNERS          логотипы партнёров
 *   DRIVE_FOLDER_BOARD_PHOTOS      фото членов борда
 *   DRIVE_FOLDER_EVENTS            папки мероприятий (без неё — «Events»
 *                                  рядом с папкой обложек, создаётся сама)
 * Значение — ссылка на папку или её ID, как и у DRIVE_FOLDER.
 *
 * ПАПКИ МЕРОПРИЯТИЙ: один раз выполнить функцию installEventSync из
 * редактора (Run) — она ставит обход папок раз в 30 минут.
 *
 * ТРИ ФАЙЛА (с 5 Oct 2026): скрипт — отдельный проект под
 * info@icf-cyprus.com, таблицы — три файла в папке Data. Первый запуск —
 * функция setupDataFiles (см. её описание ниже); она же ставит обход папок.
 * Секрет сайтов PEOPLE_API_SECRET — в Script Properties, не в Settings.
 * ============================================================
 */

// ==================== SETTINGS ====================

/**
 * Read settings from the "Settings" sheet.
 * Returns an object with key-value pairs.
 * Falls back to defaults if sheet or key is missing.
 */
/**
 * Extract Google Drive folder ID from a full URL or plain ID.
 * Accepts:
 *   https://drive.google.com/drive/folders/ABC123
 *   https://drive.google.com/drive/u/0/folders/ABC123
 *   ABC123
 */
function parseDriveFolderId(value) {
  if (!value) return '';
  var match = value.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (match) return match[1];
  // Already a plain ID (no slashes)
  if (value.indexOf('/') === -1) return value;
  return value;
}

/**
 * Extract Google Sheet ID from a full URL or plain ID.
 * Accepts:
 *   https://docs.google.com/spreadsheets/d/ABC123/edit
 *   https://docs.google.com/spreadsheets/d/ABC123/edit#gid=0
 *   ABC123
 */
function parseSheetId(value) {
  if (!value) return '';
  var match = value.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (match) return match[1];
  if (value.indexOf('/') === -1) return value;
  return value;
}

// ==================== DATA FILES ====================

/*
   Three spreadsheets, one per block of work (site BACKLOG #34), all in the
   chapter's Data folder:
     registry — the membership desk: applications, edit links, the member list
     events   — the events director: the plan and its media
     board    — the board: who sits on it, partners, articles, settings
   The script is standalone and opens each file by the ID that setupDataFiles
   stored in Script Properties. Before that has run — or in the old project,
   bound to the one big spreadsheet — every tab comes from the active
   spreadsheet, exactly as it always did.
*/
var DATA_FILES = {
  registry: { name: 'Registry & membership', tabs: ['Submissions', 'EditTokens', 'Members'] },
  events: { name: 'Events & media', tabs: ['Event plan', 'Event media', 'Events'] },
  board: { name: 'Board, partners & settings', tabs: ['Board', 'Partners', 'Articles', 'Settings'] },
};

function fileForTab_(tab) {
  for (var key in DATA_FILES) {
    if (DATA_FILES[key].tabs.indexOf(tab) !== -1) return key;
  }
  return '';
}

var openBooks_ = {};

/** The spreadsheet a tab lives in. Unknown tabs go with the board's file. */
function bookFor_(tab) {
  var key = fileForTab_(tab) || 'board';
  if (openBooks_[key]) return openBooks_[key];
  var id = PropertiesService.getScriptProperties().getProperty('DATA_FILE_' + key.toUpperCase());
  var book = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!book) throw new Error('No data file for "' + tab + '": run setupDataFiles first');
  openBooks_[key] = book;
  return book;
}

function sheetFor_(tab) {
  return bookFor_(tab).getSheetByName(tab);
}

var sheetZone__ = '';

/**
 * All three files share one timezone — setupDataFiles copies it from the old file.
 * Asked once per run: every date cell goes through here, and each question is a
 * round trip to Google — 76 members took 34 s and the membership desk gave up.
 */
function sheetZone_() {
  if (!sheetZone__) sheetZone__ = bookFor_('Submissions').getSpreadsheetTimeZone() || 'Etc/UTC';
  return sheetZone__;
}

/*
   The secret the two sites send with every private request. It lives in
   Script Properties, which only the script's owner sees; a Settings cell is
   readable by anybody who can edit the board's file. The Settings row is
   still honoured so the old project keeps working until it is archived.
*/
function peopleSecret_() {
  var prop = PropertiesService.getScriptProperties().getProperty('PEOPLE_API_SECRET');
  if (prop && prop.trim()) return prop.trim();
  return (getSettings().PEOPLE_API_SECRET || '').toString().trim();
}

/**
 * Run ONCE from the editor of the new project, under info@icf-cyprus.com
 * (select setupDataFiles, press Run, allow access). Before running, in
 * Project Settings → Script Properties:
 *   SOURCE_SHEET       the old spreadsheet's link (shared with info@ to view)
 *   PEOPLE_API_SECRET  the new secret, the same one that goes into Vercel
 * Creates the Data folder next to Website, three spreadsheets in it, copies
 * every tab across, and installs the event-folder timer. Refuses to run a
 * second time, so a repeat cannot make a second set of files.
 */
function setupDataFiles() {
  var props = PropertiesService.getScriptProperties();
  for (var key in DATA_FILES) {
    if (props.getProperty('DATA_FILE_' + key.toUpperCase())) {
      throw new Error('Already done: DATA_FILE_' + key.toUpperCase() + ' is set. Nothing was changed.');
    }
  }
  var sourceId = parseSheetId((props.getProperty('SOURCE_SHEET') || '').trim());
  if (!sourceId) throw new Error('Set SOURCE_SHEET in Script Properties to the old spreadsheet link');
  if (!(props.getProperty('PEOPLE_API_SECRET') || '').trim()) {
    throw new Error('Set PEOPLE_API_SECRET in Script Properties first');
  }
  var source = SpreadsheetApp.openById(sourceId);
  var folder = dataFolder_(source);

  var made = {};
  for (key in DATA_FILES) {
    var spec = DATA_FILES[key];
    var book = SpreadsheetApp.create(spec.name);
    book.setSpreadsheetTimeZone(source.getSpreadsheetTimeZone());
    var blank = book.getSheets()[0];
    var copied = [];
    spec.tabs.forEach(function (tab) {
      var from = source.getSheetByName(tab);
      if (!from) return;
      from.copyTo(book).setName(tab);
      copied.push(tab);
    });
    if (copied.length) book.deleteSheet(blank);
    else blank.setName(spec.tabs[0]);
    DriveApp.getFileById(book.getId()).moveTo(folder);
    made[key] = { id: book.getId(), url: book.getUrl(), tabs: copied };
  }

  // The secret now lives in Script Properties; the copy in the board's file goes.
  var settings = SpreadsheetApp.openById(made.board.id).getSheetByName('Settings');
  if (settings) {
    var keys = settings.getRange(1, 1, settings.getLastRow(), 1).getValues();
    for (var r = keys.length - 1; r >= 0; r--) {
      if ((keys[r][0] || '').toString().trim() === 'PEOPLE_API_SECRET') settings.deleteRow(r + 1);
    }
  }

  // Tabs the old file had that none of the three claims — reported, not lost.
  var left = source.getSheets().map(function (s) { return s.getName(); })
    .filter(function (name) { return !fileForTab_(name); });

  for (key in made) props.setProperty('DATA_FILE_' + key.toUpperCase(), made[key].id);
  openBooks_ = {};
  // The old project's "On edit" trigger belonged to the old file; this one
  // colours rows in the new registry file when a Status is changed.
  installTriggers();

  var report = { folder: folder.getUrl(), files: made, notCopied: left };
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}

/**
 * Run from the editor if the project's Triggers list is empty (5 Oct 2026 it
 * was emptied by mistake). Sets the triggers again; running it twice is fine:
 *   colorByStatus   — On edit of the registry file: rows turn green / red / yellow
 *   syncEventFolders — every 30 minutes (installEventSync)
 *   publishCatalogue — every 10 minutes and on edit, once setupCatalogue has run
 */
function installTriggers() {
  var registryId = PropertiesService.getScriptProperties().getProperty('DATA_FILE_REGISTRY');
  if (!registryId) throw new Error('DATA_FILE_REGISTRY is not set: run setupDataFiles first');
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'colorByStatus') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('colorByStatus').forSpreadsheet(registryId).onEdit().create();
  if (PropertiesService.getScriptProperties().getProperty('CATALOGUE_FILE')) installCatalogueTriggers_();
  return installEventSync();
}

/**
 * The Data folder sits next to Website in the chapter's tree. Website is
 * found from the coach-photo folder in the old Settings, so no folder ID has
 * to be typed in; the folder is reused if it is already there.
 */
function dataFolder_(source) {
  var rows = source.getSheetByName('Settings').getDataRange().getValues();
  var photos = '';
  for (var i = 1; i < rows.length; i++) {
    var k = (rows[i][0] || '').toString().trim();
    if (k === 'DRIVE_FOLDER_COACHES') photos = (rows[i][1] || '').toString().trim();
  }
  if (!photos) throw new Error('DRIVE_FOLDER_COACHES is not in the old Settings: cannot find the Website folder');
  var website = DriveApp.getFolderById(parseDriveFolderId(photos)).getParents().next();
  if (website.getName() !== 'Website') {
    throw new Error('Expected the coach-photo folder inside "Website", found "' + website.getName() + '"');
  }
  var root = website.getParents().next();
  var found = root.getFoldersByName('Data');
  return found.hasNext() ? found.next() : root.createFolder('Data');
}

function getSettings() {
  var defaults = {
    SENDER_NAME: 'ICF Cyprus',
    SENDER_EMAIL: 'info@icf-cyprus.com',
    REPLY_TO: 'membership@icf-cyprus.com',
    ADMIN_EMAIL: '',
    SITE_URL: 'https://coaches.icf-cyprus.com',
    EDIT_PAGE: '/src/edit.html',
    DRIVE_FOLDER: 'https://drive.google.com/drive/folders/1wz3ucR9kxek16X0F836Nu7rAcZrMNPFr',
    REGISTRY_NAME: 'ICF Cyprus Coach Registry',
    BRAND_NAME: 'ICF Cyprus',
    COLOR_PRIMARY: '#212251',
    COLOR_SECONDARY: '#2b379b',
    COLOR_ACCENT: '#efcb30',
    COLOR_SURFACE: '#f8f0e4',
    FONT_HEADING: 'Nunito',
    FONT_BODY: 'Plus Jakarta Sans',
    LOCATION: 'Cyprus',
    COUNTRY_CODE: '+357',
    SHEET_URL: '',
    LOGO_URL: '',
  };

  var settingsSheet = sheetFor_('Settings');

  if (!settingsSheet) return defaults;

  var data = settingsSheet.getDataRange().getValues();
  var settings = {};
  for (var key in defaults) {
    settings[key] = defaults[key];
  }
  for (var i = 1; i < data.length; i++) {
    var k = (data[i][0] || '').toString().trim();
    var v = (data[i][1] || '').toString().trim();
    if (k && v) {
      settings[k] = v;
    }
  }

  // Parse URLs into IDs for internal use
  settings.DRIVE_FOLDER_ID =
    parseDriveFolderId(settings.DRIVE_FOLDER);

  // Optional per-kind folders. Absent ones fall back to DRIVE_FOLDER, so a
  // Settings sheet that predates these keys keeps behaving exactly as before.
  settings.DRIVE_FOLDER_COACHES_ID =
    parseDriveFolderId(settings.DRIVE_FOLDER_COACHES);
  settings.DRIVE_FOLDER_EVENT_COVERS_ID =
    parseDriveFolderId(settings.DRIVE_FOLDER_EVENT_COVERS);
  settings.DRIVE_FOLDER_EVENT_GALLERIES_ID =
    parseDriveFolderId(settings.DRIVE_FOLDER_EVENT_GALLERIES);
  settings.DRIVE_FOLDER_PARTNERS_ID =
    parseDriveFolderId(settings.DRIVE_FOLDER_PARTNERS);
  settings.DRIVE_FOLDER_BOARD_PHOTOS_ID =
    parseDriveFolderId(settings.DRIVE_FOLDER_BOARD_PHOTOS);
  settings.DRIVE_FOLDER_EVENTS_ID =
    parseDriveFolderId(settings.DRIVE_FOLDER_EVENTS);
  settings.SHEET_ID =
    parseSheetId(settings.SHEET_URL);

  // Fallback: check Script Properties for ADMIN_EMAIL
  if (!settings.ADMIN_EMAIL) {
    var prop = PropertiesService
      .getScriptProperties()
      .getProperty('ADMIN_EMAIL');
    if (prop) settings.ADMIN_EMAIL = prop;
  }

  return settings;
}

/*
   Bumped with every change to this file. getConfig and getCoaches return it,
   so "is the new code live?" is a request, not a guess — pasting the code
   without deploying a New version leaves the old one answering.
*/
var SCRIPT_VERSION = '2026-11-06 catalogue refreshes when a coach saves';

// ==================== MAIL ====================

/*
   Letters go out through Brevo, from SENDER_EMAIL. The chapter's domain is
   authenticated there; sent by Google as info@ they fail SPF and land in
   spam (5 Oct 2026), and MailApp garbled the dash in the subject. The key
   is BREVO_API_KEY in Script Properties. Without it — or if Brevo refuses —
   the letter still goes, through MailApp: a link in spam beats no link.
*/
function sendMail_(mail) {
  var settings = getSettings();
  var key = (PropertiesService.getScriptProperties().getProperty('BREVO_API_KEY') || '').trim();
  if (key) {
    var payload = {
      sender: { name: settings.SENDER_NAME, email: settings.SENDER_EMAIL },
      to: [{ email: mail.to }],
      subject: mail.subject,
      textContent: mail.body,
    };
    var replyTo = mail.replyTo || settings.REPLY_TO;
    if (replyTo) payload.replyTo = { email: replyTo };
    try {
      var response = UrlFetchApp.fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'post',
        contentType: 'application/json',
        headers: { 'api-key': key, accept: 'application/json' },
        payload: JSON.stringify(payload),
        muteHttpExceptions: true,
      });
      var code = response.getResponseCode();
      if (code >= 200 && code < 300) return 'brevo';
      Logger.log('Brevo refused (' + code + '): ' + response.getContentText());
    } catch (err) {
      Logger.log('Brevo unreachable: ' + err.message);
    }
  }
  MailApp.sendEmail({
    to: mail.to,
    name: settings.SENDER_NAME,
    replyTo: mail.replyTo || settings.REPLY_TO || undefined,
    subject: mail.subject,
    body: mail.body,
  });
  return 'mailapp';
}

/**
 * Run from the editor when letters arrive through Google instead of Brevo.
 * Sends nothing: asks Brevo whether it knows the key and whether the sender
 * is allowed, and writes what it found to the execution log.
 */
function checkBrevo() {
  var settings = getSettings();
  var key = (PropertiesService.getScriptProperties().getProperty('BREVO_API_KEY') || '').trim();
  Logger.log('BREVO_API_KEY: ' + (key ? key.length + ' characters, starts ' + key.slice(0, 8) : 'NOT SET'));
  Logger.log('Sender: ' + settings.SENDER_NAME + ' <' + settings.SENDER_EMAIL + '>, reply-to ' + settings.REPLY_TO);
  if (!key) return;
  var account = UrlFetchApp.fetch('https://api.brevo.com/v3/account', {
    headers: { 'api-key': key, accept: 'application/json' }, muteHttpExceptions: true,
  });
  Logger.log('Brevo /account: ' + account.getResponseCode() + ' ' + account.getContentText().slice(0, 300));
  var senders = UrlFetchApp.fetch('https://api.brevo.com/v3/senders', {
    headers: { 'api-key': key, accept: 'application/json' }, muteHttpExceptions: true,
  });
  Logger.log('Brevo /senders: ' + senders.getResponseCode() + ' ' + senders.getContentText().slice(0, 300));
}

// ==================== MAIN DISPATCHER ====================

/**
 * Main entry point — dispatches based on action field.
 * Backwards-compatible: requests without action are treated
 * as registration submissions.
 */
function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    var action = data.action || 'register';

    if (action === 'register') {
      return handleRegister(data);
    } else if (action === 'requestEditLink') {
      return handleRequestEditLink(data);
    } else if (action === 'verifyToken') {
      return handleVerifyToken(data);
    } else if (action === 'saveProfile') {
      return handleSaveProfile(data);
    } else if (action === 'getConfig') {
      return handleGetConfig();
    } else if (action === 'getPeople') {
      return handleGetPeople(data);
    } else if (action === 'saveBoardProfile') {
      return handleSaveBoardProfile(data);
    } else if (action === 'getCoaches') {
      return handleGetCoaches();
    } else if (action === 'getRoster') {
      return handleGetRoster(data);
    } else if (action === 'getPendingCoaches') {
      return handleGetPendingCoaches(data);
    } else if (action === 'saveRoster') {
      return handleSaveRoster(data);
    } else if (action === 'getContent') {
      return handleGetContent(data);
    } else if (action === 'saveContent') {
      return handleSaveContent(data);
    } else if (action === 'deleteContent') {
      return handleDeleteContent(data);
    } else if (action === 'uploadImage') {
      return handleUploadImage(data);
    } else if (action === 'getEventPlan') {
      return handleGetEventPlan(data);
    } else if (action === 'syncEventFolders') {
      return handleSyncEventFolders(data);
    } else if (action === 'migrateEventsToPlan') {
      return handleMigrateEventsToPlan(data);
    } else if (action === 'saveEventCover') {
      return handleSaveEventCover(data);
    } else if (action === 'joinProject') {
      return handleJoinProject(data);
    } else if (action === 'chooseCoach') {
      return handleChooseCoach(data);
    }

    return jsonResponse({
      success: false,
      error: 'Unknown action',
    });
  } catch (err) {
    return jsonResponse({
      success: false,
      error: err.message,
    });
  }
}

/**
 * GET handler — returns public config for frontend.
 * URL: https://script.google.com/.../exec?action=getConfig
 */
function doGet(e) {
  var action = (e.parameter.action || '').trim();
  if (action === 'getConfig') {
    return handleGetConfig();
  }
  return jsonResponse({
    success: false,
    error: 'Unknown action',
  });
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ==================== CONFIG ====================

/**
 * Return public frontend config from Settings sheet.
 * Excludes sensitive keys (ADMIN_EMAIL, DRIVE_FOLDER).
 */
function handleGetConfig() {
  var settings = getSettings();
  return jsonResponse({
    success: true,
    version: SCRIPT_VERSION,
    config: {
      brandName: settings.BRAND_NAME,
      registryName: settings.REGISTRY_NAME,
      siteUrl: settings.SITE_URL,
      editPage: settings.EDIT_PAGE,
      // No sheetId: the catalogue reads through getCoaches, and the
      // spreadsheet's ID is nobody's business once it is private.
      location: settings.LOCATION,
      countryCode: settings.COUNTRY_CODE,
      logoUrl: settings.LOGO_URL,
      colors: {
        primary: settings.COLOR_PRIMARY,
        secondary: settings.COLOR_SECONDARY,
        accent: settings.COLOR_ACCENT,
        surface: settings.COLOR_SURFACE,
      },
      fonts: {
        heading: settings.FONT_HEADING,
        body: settings.FONT_BODY,
      },
    },
  });
}

// ==================== PUBLIC CATALOGUE ====================

/*
   The catalogue used to read the Submissions tab straight from Google as CSV,
   which only works while the spreadsheet is shared as "anyone with the link" —
   and that shares every tab: pending and rejected applications, edit tokens,
   the member list, Settings with the API secret. So the catalogue asks here
   instead, and the spreadsheet can stay private.

   Only approved coaches, and only the columns a card shows. Anything not on
   this list — status, ICF membership, submission time, columns added later —
   never leaves the sheet.
*/
var PUBLIC_COACH_COLUMNS = [
  'Name', 'Email', 'ICF Level', 'Photo', 'Specializations', 'Languages',
  'Format', 'Price Min', 'Price Max', 'Bio 1', 'Bio 1 Language', 'Bio 2',
  'Bio 2 Language', 'WhatsApp', 'Telegram', 'Instagram', 'LinkedIn', 'Facebook',
];

/**
 * POST { action: 'getCoaches' } — no secret: this is what the public page shows.
 * Returns { headers: [...], rows: [[...], ...] } in the column order above.
 * Since 8 Oct 2026 the page reads the open Catalogue file instead; this stays
 * for a Vercel without CATALOGUE_SHEET_ID.
 */
function handleGetCoaches() {
  return jsonResponse({
    success: true, version: SCRIPT_VERSION, headers: PUBLIC_COACH_COLUMNS, rows: publicCoachRows_(),
  });
}

/** The catalogue's rows: approved, still members, consenting, with a name. */
function publicCoachRows_() {
  var sheet = sheetFor_('Submissions');
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];

  var headers = values[0].map(function (h) { return (h || '').toString().trim(); });
  var statusAt = columnIndex_(headers, ['Status']);
  var at = PUBLIC_COACH_COLUMNS.map(function (name) { return columnIndex_(headers, [name]); });
  var leavers = membershipIndex_();

  var rows = [];
  for (var i = 1; i < values.length; i++) {
    // No Status column, or a blank status, has always meant "approved" here.
    var status = statusAt === -1 ? '' : (values[i][statusAt] || '').toString().trim().toLowerCase();
    if (status && status !== 'approved') continue;
    if (membershipPaused_(leavers, headers, values[i])) continue;
    if (consentAnswer_(headers, values[i], PUBLISH_CONSENT) === 'no') continue;
    var row = at.map(function (index) {
      if (index === -1) return '';
      var v = values[i][index];
      return v === null || v === undefined ? '' : v.toString();
    });
    if (!row[0].trim()) continue; // no name, no card
    rows.push(row);
  }
  return rows;
}

// ==================== OPEN CATALOGUE FILE ====================

/*
   Asking this script for the catalogue made the page wait on Google: a
   3-second run sometimes sat in Google's queue for 30 s and more (8 Oct 2026),
   and the first morning visitor saw an error. So the catalogue is copied into
   a file of its own, shared as "anyone with the link can view", and the site
   reads that file the way it read the old spreadsheet — fast, and without
   this script in the way.

   The file holds only what the page already shows to everybody: the columns
   above, for coaches who are approved and agreed to be published. The
   registry itself stays private.

   The copy is refreshed after every edit in the registry file and every
   10 minutes (membership changes, coaches' own edits from the edit page).
*/
var CATALOGUE_FILE_NAME = 'Coach catalogue (public)';

/**
 * Run ONCE from the editor (select setupCatalogue, press Run). Makes the open
 * file next to the three data files, shares it, sets its two triggers and
 * fills it. Running it again reuses the file and only resets the triggers.
 * The log shows the file's ID — that goes into Vercel as CATALOGUE_SHEET_ID.
 */
function setupCatalogue() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('CATALOGUE_FILE');
  if (!id) {
    var registryId = props.getProperty('DATA_FILE_REGISTRY');
    if (!registryId) throw new Error('DATA_FILE_REGISTRY is not set: run setupDataFiles first');
    var folder = DriveApp.getFileById(registryId).getParents().next();
    var book = SpreadsheetApp.create(CATALOGUE_FILE_NAME);
    book.getSheets()[0].setName('Catalogue');
    DriveApp.getFileById(book.getId()).moveTo(folder);
    id = book.getId();
    props.setProperty('CATALOGUE_FILE', id);
  }

  var shared = 'yes';
  try {
    DriveApp.getFileById(id).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    shared = 'NO — share it by hand: Share → General access → Anyone with the link → Viewer (' + err.message + ')';
  }

  installCatalogueTriggers_();
  var result = publishCatalogue();

  var report = {
    CATALOGUE_SHEET_ID: id,
    url: 'https://docs.google.com/spreadsheets/d/' + id + '/edit',
    sharedWithAnyoneWithLink: shared,
    published: result,
  };
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}

/** Both triggers, replacing earlier ones, so running it twice does no harm. */
function installCatalogueTriggers_() {
  var registryId = PropertiesService.getScriptProperties().getProperty('DATA_FILE_REGISTRY');
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var fn = t.getHandlerFunction();
    if (fn === 'publishCatalogue' || fn === 'publishCatalogueOnEdit') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('publishCatalogue').timeBased().everyMinutes(10).create();
  if (registryId) {
    ScriptApp.newTrigger('publishCatalogueOnEdit').forSpreadsheet(registryId).onEdit().create();
  }
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'publishProjectPlacesOnEdit') ScriptApp.deleteTrigger(t);
  });
  var projectsId = PropertiesService.getScriptProperties().getProperty('PROJECTS_FILE');
  if (projectsId) {
    ScriptApp.newTrigger('publishProjectPlacesOnEdit').forSpreadsheet(projectsId).onEdit().create();
  }
}

/** An edit in the registry file: only Submissions and Members change the catalogue. */
function publishCatalogueOnEdit(e) {
  var tab = e && e.range ? e.range.getSheet().getName() : '';
  if (tab && tab !== 'Submissions' && tab !== 'Members') return;
  publishCatalogue();
}

/**
 * Copies the catalogue rows into the open file. Writes only when something
 * changed, so the file's history is not one entry every 10 minutes.
 * Returns 'written N', 'unchanged', 'busy' or 'no file'.
 */
function publishCatalogue() {
  var id = PropertiesService.getScriptProperties().getProperty('CATALOGUE_FILE');
  if (!id) return 'no file';
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return 'busy';
  try {
    var table = [PUBLIC_COACH_COLUMNS].concat(publicCoachRows_());
    var sheet = SpreadsheetApp.openById(id).getSheets()[0];
    if (!catalogueChanged_(sheet.getDataRange().getDisplayValues(), table)) return 'unchanged';
    sheet.clearContents();
    // Plain text, so "+357 99…" stays a phone number and not a sum.
    sheet.getRange(1, 1, table.length, table[0].length).setNumberFormat('@').setValues(table);
    return 'written ' + (table.length - 1);
  } finally {
    try { publishProjectPlaces_(); } catch (err) { Logger.log('places: ' + err.message); }
    lock.releaseLock();
  }
}

/** True when the file's cells differ from the table that should be there. */
function catalogueChanged_(current, table) {
  var trim = function (rows) {
    return rows
      .map(function (r) { return r.map(function (v) { return (v === null || v === undefined ? '' : v).toString(); }); })
      .filter(function (r) { return r.some(function (v) { return v !== ''; }); });
  };
  return JSON.stringify(trim(current)) !== JSON.stringify(trim(table));
}

/*
   A coach whose ICF membership ended is paused, not removed: the row, photo
   and consents stay, and the card comes back by itself once the membership
   desk marks them a member again. Deleting on a roster glitch and asking a
   coach to register again is the failure this avoids.

   Paused means the Members sheet has the coach only in rows that ended:
   Status = left, or a "Member until" more than MEMBERSHIP_GRACE_DAYS in the
   past (F-034 — ICF renewals often arrive weeks late, and the roster is only
   as fresh as the last export). A coach the roster does not know at all
   stays visible — a missing match is not evidence that somebody left, and
   coaches from other ICF chapters are not in our roster.

   Matching is by email. When a coach registered with a different address
   than ICF has, type their Member ID (from the Members sheet) into an
   optional "Member ID" column in Submissions; that wins over the email.
*/
var MEMBERSHIP_GRACE_DAYS = 30;

function membershipIndex_() {
  var index = { endedIds: {}, endedEmails: {}, currentIds: {}, currentEmails: {} };
  var roster = readRoster_();
  var cutoff = roster.length ? isoDaysBefore_(todayInSheetZone_(), MEMBERSHIP_GRACE_DAYS) : '';
  roster.forEach(function (row) {
    // Dates are yyyy-MM-dd (readRoster_), so they compare as text.
    var ended = row.status.toLowerCase() === 'left' || (!!row.memberUntil && row.memberUntil < cutoff);
    if (row.memberId) index[ended ? 'endedIds' : 'currentIds'][row.memberId] = true;
    index[ended ? 'endedEmails' : 'currentEmails'][row.email] = true;
  });
  return index;
}

/** The yyyy-MM-dd date `days` before `iso`. */
function isoDaysBefore_(iso, days) {
  var d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** True when this Submissions row belongs to a member who left or lapsed. */
function membershipPaused_(index, headers, row) {
  var idAt = columnIndex_(headers, ['Member ID']);
  var id = idAt === -1 ? '' : (row[idAt] || '').toString().trim().replace(/\.0+$/, '');
  if (id) return !!index.endedIds[id] && !index.currentIds[id];
  var emailAt = columnIndex_(headers, ['Email', 'E-mail']);
  var email = emailAt === -1 ? '' : (row[emailAt] || '').toString().trim().toLowerCase();
  return !!email && !!index.endedEmails[email] && !index.currentEmails[email];
}

// ==================== CONSENTS (G-028) ====================

/*
   Two permissions from the registration and edit forms, kept as the date each
   was given — that date is the record GDPR asks for.

   Publish consent: required by the form. "no" typed into the cell by hand hides
   the card. A blank cell means a coach who registered before the box existed;
   they registered in order to be listed, so blank counts as given.

   Social media consent: the date, or "no". Blank = never asked; the edit form
   asks the next time the coach opens it.
*/
var PUBLISH_CONSENT = ['Publish consent'];
var SOCIAL_CONSENT = ['Social media consent'];

function todayInSheetZone_() {
  return Utilities.formatDate(new Date(),
    sheetZone_(), 'yyyy-MM-dd');
}

/** Writes the answers into row `rowNum` (1-based), adding the columns if the sheet lacks them. */
function writeConsents_(sheet, rowNum, data) {
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
    .map(function (h) { return (h || '').toString().trim(); });
  var publishAt = ensureColumn_(sheet, headers, PUBLISH_CONSENT, PUBLISH_CONSENT[0]);
  var socialAt = ensureColumn_(sheet, headers, SOCIAL_CONSENT, SOCIAL_CONSENT[0]);
  var today = todayInSheetZone_();

  // Keep the first date a permission was given; re-saving the form does not move it.
  var publishCell = sheet.getRange(rowNum, publishAt + 1);
  if (data.publishConsent === true) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(consentText_(publishCell.getValue()))) publishCell.setValue(today);
  } else if (data.publishConsent === false) {
    publishCell.setValue('no');
  }

  var socialCell = sheet.getRange(rowNum, socialAt + 1);
  if (data.socialConsent === true) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(consentText_(socialCell.getValue()))) socialCell.setValue(today);
  } else if (data.socialConsent === false) {
    socialCell.setValue('no');
  }
}

/** A consent cell as text: a date cell becomes YYYY-MM-DD. */
function consentText_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') return formatDate_(value);
  return (value === null || value === undefined ? '' : value).toString().trim();
}

/** "yes", "no" or "" (never asked) — for the edit form. */
function consentAnswer_(headers, row, names) {
  var at = columnIndex_(headers, names);
  if (at === -1) return '';
  var text = consentText_(row[at]).toLowerCase();
  if (!text) return '';
  return text === 'no' ? 'no' : 'yes';
}

// ==================== REGISTRATION ====================

/**
 * Handle new coach registration.
 */
function handleRegister(data) {
  var settings = getSettings();
  var sheet = sheetFor_('Submissions');

  if (!sheet) {
    return jsonResponse({
      success: false,
      error: 'Submissions tab not found',
    });
  }

  var photoUrl = '';
  if (data.photoBase64) {
    try {
      photoUrl = uploadImage_(
        data.photoBase64,
        data.photoFilename,
        data.name || 'coach',
        400,
        'coach'
      );
    } catch (photoErr) {
      photoUrl = '';
    }
  }

  sheet.appendRow([
    'pending',
    data.name || '',
    data.email || '',
    data.icfLevel || '',
    photoUrl,
    (data.specializations || []).join(', '),
    (data.languages || []).join(', '),
    data.format || '',
    data.priceMin || '',
    data.priceMax || '',
    data.bio1 || data.bio || '',
    data.bio1Language || '',
    data.bio2 || '',
    data.bio2Language || '',
    data.whatsapp || '',
    data.telegram || '',
    data.instagram || '',
    data.linkedin || '',
    data.facebook || '',
    data.icfMembership || '',
    new Date().toISOString(),
  ]);

  var lastRow = sheet.getLastRow();
  writeConsents_(sheet, lastRow, data);
  sheet.getRange(lastRow, 1, 1, sheet.getLastColumn())
    .setBackground('#fff2cc');

  var statusCell = sheet.getRange(lastRow, 1);
  var rule = SpreadsheetApp.newDataValidation()
    .requireValueInList(
      ['pending', 'approved', 'rejected'], true
    )
    .build();
  statusCell.setDataValidation(rule);

  if (settings.ADMIN_EMAIL) {
    sendMail_({
      to: settings.ADMIN_EMAIL,
      subject: 'New coach registration: '
        + (data.name || 'Unknown'),
      body: 'A new coach has submitted a registration:\n\n'
        + 'Name: ' + (data.name || '') + '\n'
        + 'Email: ' + (data.email || '') + '\n'
        + 'ICF Level: ' + (data.icfLevel || '') + '\n'
        + 'Specializations: '
        + (data.specializations || []).join(', ') + '\n\n'
        + 'Review in the "Submissions" tab:\n'
        + bookFor_('Submissions').getUrl() + '\n\n'
        + settings.REGISTRY_NAME,
    });
  }

  return jsonResponse({ success: true });
}

// ==================== EDIT: REQUEST LINK ====================

/**
 * Handle request for edit link.
 * Finds approved coach by email, generates a token,
 * stores it in EditTokens tab, and sends email.
 * Always returns success to prevent email enumeration.
 */
function handleRequestEditLink(data) {
  var settings = getSettings();
  var email = (data.email || '').trim().toLowerCase();
  if (!email) return jsonResponse({ success: true });

  var sheet = sheetFor_('Submissions');
  if (!sheet) return jsonResponse({ success: true });

  // Find approved coach by email
  var dataRange = sheet.getDataRange().getValues();
  var coachRow = -1;
  for (var i = 1; i < dataRange.length; i++) {
    if (dataRange[i][2].toString().trim().toLowerCase()
        === email
        && dataRange[i][0].toString().trim().toLowerCase()
        === 'approved') {
      coachRow = i;
      break;
    }
  }

  if (coachRow === -1) {
    return jsonResponse({ success: true });
  }

  // Get or create EditTokens tab
  var tokensSheet = sheetFor_('EditTokens');
  if (!tokensSheet) {
    tokensSheet = bookFor_('EditTokens').insertSheet('EditTokens');
    tokensSheet.appendRow([
      'Email', 'Token', 'ExpiresAt', 'Used',
    ]);
  }

  // Rate limit: no token sent in last 5 minutes
  var tokenData = tokensSheet.getDataRange().getValues();
  var now = new Date();
  var fiveMinAgo = new Date(
    now.getTime() - 5 * 60 * 1000
  );
  for (var j = 1; j < tokenData.length; j++) {
    if (tokenData[j][0].toString().trim().toLowerCase()
        === email) {
      var expiresAt = new Date(tokenData[j][2]);
      // expiresAt minus 24h = created time
      var createdTime = new Date(
        expiresAt.getTime() - 24 * 60 * 60 * 1000
      );
      if (createdTime > fiveMinAgo) {
        return jsonResponse({ success: true });
      }
    }
  }

  // Generate token
  var token = Utilities.getUuid();
  var expires = new Date(
    now.getTime() + 24 * 60 * 60 * 1000
  );
  tokensSheet.appendRow([
    email, token, expires.toISOString(), false,
  ]);

  // Send email
  var editUrl = settings.SITE_URL
    + settings.EDIT_PAGE + '?token=' + token;
  sendMail_({
    to: email,
    subject: 'Edit your coach profile — '
      + settings.SENDER_NAME,
    body: 'Hello,\n\n'
      + 'You requested to edit your coach profile '
      + 'in the ' + settings.REGISTRY_NAME + '.\n\n'
      + 'Click this link to edit your profile:\n'
      + editUrl + '\n\n'
      + 'This link is valid for 24 hours.\n\n'
      + 'If you did not request this, '
      + 'please ignore this email.\n\n'
      + settings.REGISTRY_NAME + '\n'
      + settings.SITE_URL,
  });

  return jsonResponse({ success: true });
}

// ==================== EDIT: VERIFY TOKEN ====================

/**
 * Verify an edit token and return the coach's profile.
 */
function handleVerifyToken(data) {
  var token = (data.token || '').trim();
  if (!token) {
    return jsonResponse({
      success: false,
      error: 'No token',
    });
  }

  var tokensSheet = sheetFor_('EditTokens');
  if (!tokensSheet) {
    return jsonResponse({
      success: false,
      error: 'Invalid token',
    });
  }

  var tokenData = tokensSheet.getDataRange().getValues();
  var tokenRow = -1;
  var tokenEmail = '';
  for (var i = 1; i < tokenData.length; i++) {
    if (tokenData[i][1] === token) {
      tokenRow = i;
      tokenEmail = tokenData[i][0].toString()
        .trim().toLowerCase();
      break;
    }
  }

  if (tokenRow === -1) {
    return jsonResponse({
      success: false,
      error: 'Invalid token',
    });
  }

  var expiresAt = new Date(tokenData[tokenRow][2]);
  if (new Date() > expiresAt) {
    return jsonResponse({
      success: false,
      error: 'Token expired',
    });
  }

  if (tokenData[tokenRow][3] === true
      || tokenData[tokenRow][3] === 'true') {
    return jsonResponse({
      success: false,
      error: 'Token already used',
    });
  }

  // Find coach in Submissions
  var sheet = sheetFor_('Submissions');
  var allData = sheet.getDataRange().getValues();
  for (var j = 1; j < allData.length; j++) {
    var row = allData[j];
    if (row[2].toString().trim().toLowerCase()
        === tokenEmail
        && row[0].toString().trim().toLowerCase()
        === 'approved') {
      return jsonResponse({
        success: true,
        // The coach can still edit; the page tells them the card is hidden.
        paused: membershipPaused_(membershipIndex_(), allData[0], row),
        profile: {
          name: row[1] || '',
          email: row[2] || '',
          icfLevel: row[3] || '',
          photo: row[4] || '',
          specializations: row[5] || '',
          languages: row[6] || '',
          format: row[7] || '',
          priceMin: row[8] || '',
          priceMax: row[9] || '',
          bio1: row[10] || '',
          bio1Language: row[11] || '',
          bio2: row[12] || '',
          bio2Language: row[13] || '',
          whatsapp: row[14] || '',
          telegram: row[15] || '',
          instagram: row[16] || '',
          linkedin: row[17] || '',
          facebook: row[18] || '',
          publishConsent: consentAnswer_(allData[0], row, PUBLISH_CONSENT),
          socialConsent: consentAnswer_(allData[0], row, SOCIAL_CONSENT),
        },
      });
    }
  }

  return jsonResponse({
    success: false,
    error: 'Coach not found',
  });
}

// ==================== EDIT: SAVE PROFILE ====================

/**
 * Save edited profile. Re-verifies token, updates the
 * Submissions row, marks token as used.
 */
function handleSaveProfile(data) {
  var token = (data.token || '').trim();
  if (!token) {
    return jsonResponse({
      success: false,
      error: 'No token',
    });
  }

  var tokensSheet = sheetFor_('EditTokens');
  if (!tokensSheet) {
    return jsonResponse({
      success: false,
      error: 'Invalid token',
    });
  }

  var tokenData = tokensSheet.getDataRange().getValues();
  var tokenRow = -1;
  var tokenEmail = '';
  for (var i = 1; i < tokenData.length; i++) {
    if (tokenData[i][1] === token) {
      tokenRow = i;
      tokenEmail = tokenData[i][0].toString()
        .trim().toLowerCase();
      break;
    }
  }

  if (tokenRow === -1) {
    return jsonResponse({
      success: false,
      error: 'Invalid token',
    });
  }

  var expiresAt = new Date(tokenData[tokenRow][2]);
  if (new Date() > expiresAt) {
    return jsonResponse({
      success: false,
      error: 'Token expired',
    });
  }

  if (tokenData[tokenRow][3] === true
      || tokenData[tokenRow][3] === 'true') {
    return jsonResponse({
      success: false,
      error: 'Token already used',
    });
  }

  // Find coach row
  var sheet = sheetFor_('Submissions');
  var allData = sheet.getDataRange().getValues();
  var coachRowNum = -1;
  for (var j = 1; j < allData.length; j++) {
    if (allData[j][2].toString().trim().toLowerCase()
        === tokenEmail
        && allData[j][0].toString().trim().toLowerCase()
        === 'approved') {
      coachRowNum = j + 1; // 1-indexed
      break;
    }
  }

  if (coachRowNum === -1) {
    return jsonResponse({
      success: false,
      error: 'Coach not found',
    });
  }

  // Handle photo
  var photoUrl = allData[coachRowNum - 1][4] || '';
  if (data.photoBase64) {
    try {
      var uploaded = uploadImage_(
        data.photoBase64,
        data.photoFilename,
        data.name || 'coach',
        400,
        'coach'
      );
      if (uploaded) photoUrl = uploaded;
    } catch (photoErr) {
      // keep existing photo on error
    }
  }

  // Update row (B through S = 18 columns)
  var range = sheet.getRange(coachRowNum, 2, 1, 18);
  range.setValues([[
    data.name || '',
    tokenEmail,
    data.icfLevel || '',
    photoUrl,
    (data.specializations || []).join(', '),
    (data.languages || []).join(', '),
    data.format || '',
    data.priceMin || '',
    data.priceMax || '',
    data.bio1 || '',
    data.bio1Language || '',
    data.bio2 || '',
    data.bio2Language || '',
    data.whatsapp || '',
    data.telegram || '',
    data.instagram || '',
    data.linkedin || '',
    data.facebook || '',
  ]]);

  writeConsents_(sheet, coachRowNum, data);

  // Mark token as used
  tokensSheet.getRange(tokenRow + 1, 4).setValue(true);

  // A script's own writes do not fire the on-edit trigger, so without this the
  // card waited for the 10-minute timer. The profile is saved by now: a failure
  // here must not tell the coach it was not, and the timer will catch up.
  try {
    publishCatalogue();
  } catch (publishErr) {
    Logger.log('publish after save: ' + publishErr.message);
  }

  return jsonResponse({ success: true });
}

// ==================== COLOR CODING ====================

/**
 * Automatically colors a row when the Status cell is changed.
 * Set this up as an onEdit trigger.
 */
function colorByStatus(e) {
  var sheet = e.source.getActiveSheet();
  if (sheet.getName() !== 'Submissions') return;

  var range = e.range;
  var col = range.getColumn();
  var row = range.getRow();

  if (col !== 1 || row === 1) return;

  var status = range.getValue().toString().toLowerCase().trim();
  var rowRange = sheet.getRange(row, 1, 1, sheet.getLastColumn());

  if (status === 'approved') {
    rowRange.setBackground('#d9ead3');
  } else if (status === 'rejected') {
    rowRange.setBackground('#f4cccc');
  } else if (status === 'pending') {
    rowRange.setBackground('#fff2cc');
  }
}

/**
 * Recolors ALL rows based on their current Status value.
 * Run manually if colors get out of sync.
 */
function colorAllRows() {
  var sheet = sheetFor_('Submissions');
  if (!sheet) return;

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  for (var row = 2; row <= lastRow; row++) {
    var status = sheet.getRange(row, 1).getValue()
      .toString().toLowerCase().trim();
    var rowRange = sheet.getRange(row, 1, 1, sheet.getLastColumn());

    if (status === 'approved') {
      rowRange.setBackground('#d9ead3');
    } else if (status === 'rejected') {
      rowRange.setBackground('#f4cccc');
    } else if (status === 'pending') {
      rowRange.setBackground('#fff2cc');
    }
  }
}

/**
 * Adds a dropdown list (pending / approved / rejected) to every
 * Status cell in the Submissions tab.
 * Run once during initial setup.
 */
function addStatusDropdown() {
  var sheet = sheetFor_('Submissions');
  if (!sheet) return;

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  var range = sheet.getRange(2, 1, lastRow - 1, 1);
  var rule = SpreadsheetApp.newDataValidation()
    .requireValueInList(['pending', 'approved', 'rejected'], true)
    .build();
  range.setDataValidation(rule);
}

/**
 * Creates the Settings sheet with default values.
 * Run once during initial setup.
 */
function createSettingsSheet() {
  var ss = bookFor_('Settings');
  var existing = ss.getSheetByName('Settings');
  if (existing) return;

  var sheet = ss.insertSheet('Settings');
  sheet.getRange('A1:B1').setValues([['Key', 'Value']]);
  sheet.getRange('A2:B18').setValues([
    ['SENDER_NAME', 'ICF Cyprus'],
    ['ADMIN_EMAIL', ''],
    ['SITE_URL', 'https://coaches.icf-cyprus.com'],
    ['EDIT_PAGE', '/src/edit.html'],
    ['DRIVE_FOLDER', 'https://drive.google.com/drive/folders/1wz3ucR9kxek16X0F836Nu7rAcZrMNPFr'],
    ['REGISTRY_NAME', 'ICF Cyprus Coach Registry'],
    ['BRAND_NAME', 'ICF Cyprus'],
    ['COLOR_PRIMARY', '#212251'],
    ['COLOR_SECONDARY', '#2b379b'],
    ['COLOR_ACCENT', '#efcb30'],
    ['COLOR_SURFACE', '#f8f0e4'],
    ['FONT_HEADING', 'Nunito'],
    ['FONT_BODY', 'Plus Jakarta Sans'],
    ['LOCATION', 'Cyprus'],
    ['COUNTRY_CODE', '+357'],
    ['SHEET_URL', ''],
    ['LOGO_URL', ''],
    ['', ''],
  ]);
  sheet.getRange('A1:B1').setFontWeight('bold');
  sheet.autoResizeColumns(1, 2);
}


/* ============================================================
   PEOPLE LISTS — board access and the ICF member roster
   Used by the chapter website: who may sign in to its admin,
   and when each member's ICF membership runs out.

   Sheets (created automatically on first call):
     "Board"    — Email | Name | Role | Expiration date | Photo | Bio
     "Members"  — Email | Name | Member until, plus the membership desk's
                  columns (see ROSTER_COLUMNS), added on its first write

   Photo and Bio are what the website shows on its board page; the
   admin writes them through saveBoardProfile. The other columns are
   the board's to edit by hand.

   Requires PEOPLE_API_SECRET in Script Properties (see peopleSecret_).
   The /exec URL is public and these are email addresses, so the
   endpoint refuses any request without the matching secret.
   ============================================================ */

var BOARD_SHEET = 'Board';
var MEMBERS_SHEET = 'Members';

/**
 * Returns the board access list and the member roster.
 * Requires the shared secret (peopleSecret_).
 */
function handleGetPeople(data) {
  var expected = peopleSecret_();

  if (!expected) {
    return jsonResponse({
      success: false,
      error: 'PEOPLE_API_SECRET is not set (Script Properties)',
    });
  }
  if (((data && data.secret) || '').toString().trim() !== expected) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }

  return jsonResponse({
    success: true,
    board: readBoard_(),
    members: readMembers_(),
  });
}

/**
 * Find a column by header name. Reading by position breaks the moment somebody
 * inserts a column; reading by name survives it, and lets people label the
 * column whichever way reads naturally to them.
 */
function columnIndex_(headers, names) {
  for (var i = 0; i < headers.length; i++) {
    var header = (headers[i] || '').toString().trim().toLowerCase();
    for (var j = 0; j < names.length; j++) {
      if (header === names[j].toLowerCase()) return i;
    }
  }
  return -1;
}

/** Append a header the sheet does not have yet, so older sheets pick up new fields. */
function ensureColumn_(sheet, headers, names, label) {
  var index = columnIndex_(headers, names);
  if (index !== -1) return index;
  sheet.getRange(1, headers.length + 1).setValue(label).setFontWeight('bold');
  headers.push(label);
  return headers.length - 1;
}

/**
 * "2023" from whatever the cell holds: a typed year, or a date Sheets made of
 * it. A column added a moment ago has no cell yet — that is "".
 */
function boardYear_(value) {
  if (value instanceof Date) return String(value.getFullYear());
  var text = (value === undefined || value === null ? '' : value).toString();
  var year = text.match(/\b(19|20)\d{2}\b/);
  return year ? year[0] : '';
}

/** Board members who may sign in to the website admin. */
function readBoard_() {
  var sheet = ensureSheet_(BOARD_SHEET, ['Email', 'Name', 'Role', 'Expiration date']);
  var rows = sheet.getDataRange().getValues();
  if (rows.length === 0) return [];

  var headers = rows[0];
  var emailAt = columnIndex_(headers, ['Email', 'E-mail']);
  var nameAt = columnIndex_(headers, ['Name']);
  var roleAt = columnIndex_(headers, ['Role']);
  var untilAt = ensureColumn_(
    sheet, headers,
    ['Expiration date', 'Expires', 'Until', 'Term ends'],
    'Expiration date'
  );
  var photoAt = ensureColumn_(sheet, headers, ['Photo', 'Photo URL'], 'Photo');
  var bioAt = ensureColumn_(sheet, headers, ['Bio', 'About'], 'Bio');
  // The year they joined the board, shown as "since 2023" on the About page.
  var sinceAt = ensureColumn_(sheet, headers, ['Since', 'Board since', 'On the board since'], 'Since');
  if (emailAt === -1) return [];

  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var email = (rows[i][emailAt] || '').toString().trim().toLowerCase();
    if (!email || email.indexOf('@') === -1) continue;
    out.push({
      email: email,
      name: nameAt === -1 ? '' : (rows[i][nameAt] || '').toString().trim(),
      role: roleAt === -1 ? '' : (rows[i][roleAt] || '').toString().trim(),
      // Blank means no end date — a permanent seat, not an expired one.
      until: formatDate_(rows[i][untilAt]),
      photo: (rows[i][photoAt] || '').toString().trim(),
      bio: (rows[i][bioAt] || '').toString().trim(),
      since: boardYear_(rows[i][sinceAt]),
    });
  }
  return out;
}

/**
 * Set the photo and bio the website shows for one board member.
 * POST { action: 'saveBoardProfile', secret, email, photo, bio }
 *
 * Only these two columns are written. Who is on the board, in which role and
 * until when stays a hand-edited decision in the sheet: the website admin
 * must not be able to add a seat, because a seat is also a sign-in.
 *
 * A blank photo or bio keeps what the row already holds — the admin saves
 * both fields together, and re-uploading a photo must not wipe the text.
 */
function handleSaveBoardProfile(data) {
  if (!contentSecretOk_(data)) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }
  var email = ((data && data.email) || '').toString().trim().toLowerCase();
  if (!email || email.indexOf('@') === -1) {
    return jsonResponse({ success: false, error: 'email is required' });
  }

  var sheet = ensureSheet_(BOARD_SHEET, ['Email', 'Name', 'Role', 'Expiration date']);
  var rows = sheet.getDataRange().getValues();
  if (rows.length === 0) {
    return jsonResponse({ success: false, error: 'Not on the board' });
  }
  var headers = rows[0];
  var emailAt = columnIndex_(headers, ['Email', 'E-mail']);
  var photoAt = ensureColumn_(sheet, headers, ['Photo', 'Photo URL'], 'Photo');
  var bioAt = ensureColumn_(sheet, headers, ['Bio', 'About'], 'Bio');
  if (emailAt === -1) {
    return jsonResponse({ success: false, error: 'The Board sheet has no Email column' });
  }

  for (var i = 1; i < rows.length; i++) {
    var rowEmail = (rows[i][emailAt] || '').toString().trim().toLowerCase();
    if (rowEmail !== email) continue;

    var photo = ((data && data.photo) || '').toString().trim();
    var bio = ((data && data.bio) || '').toString().trim();
    if (photo) sheet.getRange(i + 1, photoAt + 1).setValue(photo);
    if (bio) sheet.getRange(i + 1, bioAt + 1).setValue(bio);
    return jsonResponse({ success: true });
  }
  return jsonResponse({ success: false, error: 'Not on the board' });
}

/**
 * ICF members and the date their membership runs out — current members only.
 * A row the membership desk marked `left` is history, not a member.
 */
function readMembers_() {
  return readRoster_()
    .filter(function (row) { return row.status !== 'left'; })
    .map(function (row) {
      return { email: row.email, name: row.name, until: row.memberUntil };
    });
}

/*
   The Members sheet as the membership desk keeps it (website BACKLOG #23).
   The desk reads the ICF roster export in the browser, compares it with this
   sheet and, once the director accepts, writes the result back here. Each
   field has one column; columns the sheet lacks are added on first write, and
   columns nobody here knows about are left alone.

   Dates stay text (YYYY-MM-DD), except that a real date cell typed by hand is
   read correctly. "Welcome sent" may also read "skipped".
*/
var ROSTER_COLUMNS = [
  ['memberId', 'Member ID', ['Member ID']],
  ['email', 'Email', ['Email', 'E-mail']],
  ['name', 'Name', ['Name']],
  ['firstName', 'First name', ['First name']],
  ['memberUntil', 'Member until', ['Member until', 'Expiration date', 'Expires', 'Until']],
  ['credential', 'Credential', ['Credential']],
  ['credentialAwarded', 'Credential awarded', ['Credential awarded']],
  ['teamCredential', 'Team credential', ['Team credential']],
  ['role', 'ICF role', ['ICF role']],
  ['autoRenewal', 'Auto renewal', ['Auto renewal']],
  ['status', 'Status', ['Status']],
  ['joinedOn', 'Joined on', ['Joined on']],
  ['leftOn', 'Left on', ['Left on']],
  ['welcomeSent', 'Welcome sent', ['Welcome sent']],
  ['congratulatedFor', 'Congratulated for', ['Congratulated for']],
  ['farewellSent', 'Farewell sent', ['Farewell sent']],
  ['chatsRemoved', 'Removed from chats', ['Removed from chats']],
];
var ROSTER_DATE_FIELDS = { memberUntil: 1, credentialAwarded: 1, joinedOn: 1, leftOn: 1 };

function rosterCell_(field, value) {
  if (ROSTER_DATE_FIELDS[field]) return formatDate_(value);
  if (Object.prototype.toString.call(value) === '[object Date]') return formatDate_(value);
  return (value === null || value === undefined ? '' : value).toString().trim();
}

/** Every row of the Members sheet with every known field; blanks for missing columns. */
function readRoster_() {
  var sheet = ensureSheet_(MEMBERS_SHEET, ['Email', 'Name', 'Member until']);
  var rows = sheet.getDataRange().getValues();
  if (rows.length === 0) return [];
  var headers = rows[0];
  var at = {};
  ROSTER_COLUMNS.forEach(function (c) { at[c[0]] = columnIndex_(headers, c[2]); });
  if (at.email === -1) return [];

  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var email = (rows[i][at.email] || '').toString().trim().toLowerCase();
    if (!email || email.indexOf('@') === -1) continue;
    var row = {};
    ROSTER_COLUMNS.forEach(function (c) {
      row[c[0]] = at[c[0]] === -1 ? '' : rosterCell_(c[0], rows[i][at[c[0]]]);
    });
    row.email = email;
    row.memberId = row.memberId.replace(/\.0+$/, '');
    out.push(row);
  }
  return out;
}

/**
 * POST { action: 'getRoster', secret } — the whole Members sheet for the desk.
 */
function handleGetRoster(data) {
  if (!contentSecretOk_(data)) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }
  return jsonResponse({ success: true, rows: readRoster_() });
}

/**
 * POST { action: 'getPendingCoaches', secret }
 * → { pending: 3, sheetUrl } — directory applications waiting for approval,
 * for the membership desk. Only the number leaves: no names, no emails.
 */
function handleGetPendingCoaches(data) {
  if (!contentSecretOk_(data)) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }
  var book = bookFor_('Submissions');
  var sheet = book.getSheetByName('Submissions');
  var values = sheet ? sheet.getDataRange().getValues() : [];
  return jsonResponse({
    success: true,
    pending: countPending_(values),
    sheetUrl: book.getUrl() + (sheet ? '#gid=' + sheet.getSheetId() : ''),
  });
}

/** Rows whose Status is "pending" — the first row is the header. */
function countPending_(values) {
  if (!values || values.length < 2) return 0;
  var headers = values[0].map(function (h) { return (h || '').toString().trim(); });
  var statusAt = columnIndex_(headers, ['Status']);
  if (statusAt === -1) return 0;
  var count = 0;
  for (var i = 1; i < values.length; i++) {
    if ((values[i][statusAt] || '').toString().trim().toLowerCase() === 'pending') count++;
  }
  return count;
}

/**
 * POST { action: 'saveRoster', secret, rows: [{ memberId, email?, ...fields }] }
 *
 * Upserts: a row is found by Member ID, or — for rows typed by hand before the
 * desk existed — by email when the sheet row has no ID yet. Only the fields
 * given are written, so marking a letter as sent touches one cell. A row that
 * matches nothing is appended. Nothing is ever deleted: a member who left stays
 * as a row with Status = left.
 */
function handleSaveRoster(data) {
  if (!contentSecretOk_(data)) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }
  var incoming = (data && data.rows) || [];
  if (!incoming.length) return jsonResponse({ success: true, written: 0 });

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sheet = ensureSheet_(MEMBERS_SHEET, ['Email', 'Name', 'Member until']);
    var rows = sheet.getDataRange().getValues();
    var headers = rows[0];
    var at = {};
    ROSTER_COLUMNS.forEach(function (c) { at[c[0]] = ensureColumn_(sheet, headers, c[2], c[1]); });
    var width = headers.length;
    // Rows read before columns were added are short; pad them to the new width.
    var grid = rows.map(function (r) {
      var copy = r.slice();
      while (copy.length < width) copy.push('');
      return copy;
    });

    var byId = {};
    var byEmail = {};
    for (var i = 1; i < grid.length; i++) {
      var id = (grid[i][at.memberId] || '').toString().trim().replace(/\.0+$/, '');
      var email = (grid[i][at.email] || '').toString().trim().toLowerCase();
      if (id) byId[id] = i;
      else if (email) byEmail[email] = i;
    }

    var written = 0;
    incoming.forEach(function (row) {
      var id = (row.memberId || '').toString().trim();
      var email = (row.email || '').toString().trim().toLowerCase();
      if (!id) return;
      var index = byId[id];
      if (index === undefined && email && byEmail[email] !== undefined) {
        index = byEmail[email];
        delete byEmail[email];
      }
      if (index === undefined) {
        var blank = [];
        for (var k = 0; k < width; k++) blank.push('');
        grid.push(blank);
        index = grid.length - 1;
      }
      byId[id] = index;
      ROSTER_COLUMNS.forEach(function (c) {
        if (row[c[0]] === undefined) return;
        grid[index][at[c[0]]] = row[c[0]] === null ? '' : row[c[0]].toString();
      });
      written++;
    });

    // Text format first, so "2026-09-30" and member numbers are not re-typed
    // by Sheets into dates and numbers on the way in.
    var range = sheet.getRange(1, 1, grid.length, width);
    range.setNumberFormat('@');
    range.setValues(grid.map(function (r) {
      return r.map(function (v) {
        return Object.prototype.toString.call(v) === '[object Date]' ? formatDate_(v) : v;
      });
    }));
    return jsonResponse({ success: true, written: written });
  } finally {
    lock.releaseLock();
  }
}

/**
 * A cell may hold a real date or typed text; both must come out as YYYY-MM-DD.
 *
 * Formatted in the spreadsheet's own timezone, not UTC. Sheets stores a date
 * cell as midnight local time, so in Cyprus reading it as UTC lands at 21:00
 * the previous day and the date comes back one day early — which, for a board
 * member's expiration date, ends their access a day before it should.
 */
function formatDate_(value) {
  if (!value) return '';
  var tz = sheetZone_();
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return Utilities.formatDate(value, tz, 'yyyy-MM-dd');
  }
  var text = value.toString().trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  var parsed = new Date(text);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, tz, 'yyyy-MM-dd');
  }
  return '';
}

/** Create the sheet with headers if somebody has not made it yet. */
function ensureSheet_(name, headers) {
  var book = bookFor_(name);
  var sheet = book.getSheetByName(name);
  if (!sheet) {
    sheet = book.insertSheet(name);
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/* ============================================================
   IMAGES ON DRIVE
   ============================================================ */

/**
 * Which folder an upload belongs in.
 *
 * Everything used to land in one folder — named "Coach Photos", and holding
 * event covers and gallery photos as well, because the code had nowhere else
 * to put them. A year of that and nobody can tell whose picture is whose.
 *
 * Each kind now has its own folder, configured in the Settings sheet:
 *
 *   coach          → DRIVE_FOLDER_COACHES          Website/Coach photos
 *   event-cover    → DRIVE_FOLDER_EVENT_COVERS     Website/Event covers
 *   event-gallery  → DRIVE_FOLDER_EVENT_GALLERIES  Website/Event galleries
 *   partner-logo   → DRIVE_FOLDER_PARTNERS         Website/Partner logos
 *   board-photo    → DRIVE_FOLDER_BOARD_PHOTOS     Website/Board photos
 *
 * Any of these left blank falls back to DRIVE_FOLDER, which is also what an
 * unknown or missing kind gets. So this can be rolled out one folder at a time,
 * and a Settings sheet written before these keys existed keeps working.
 */
function folderIdForKind_(settings, kind) {
  var byKind = {
    'coach': settings.DRIVE_FOLDER_COACHES_ID,
    'event-cover': settings.DRIVE_FOLDER_EVENT_COVERS_ID,
    'event-gallery': settings.DRIVE_FOLDER_EVENT_GALLERIES_ID,
    'partner-logo': settings.DRIVE_FOLDER_PARTNERS_ID,
    'board-photo': settings.DRIVE_FOLDER_BOARD_PHOTOS_ID
  };
  return byKind[kind] || settings.DRIVE_FOLDER_ID || '';
}

/**
 * Put an image on Drive and return a link that renders on a public page.
 *
 * Sharing is set on the FILE rather than inherited from the folder. Inheriting
 * meant the folder itself had to be open "anyone with the link" for photos to
 * show at all — which let anyone holding the folder link page through every
 * photo in one go. Per-file sharing keeps each image reachable by its own link
 * while the folder stays private.
 *
 * `width` is the rendered width Drive serves: 400 is plenty for a coach
 * avatar, an event cover spans the page and needs far more.
 *
 * `kind` decides which folder the file lands in — see folderIdForKind_. It is
 * optional: without it, or without the matching folder configured, everything
 * goes where it always went.
 */
function uploadImage_(base64, filename, nameHint, width, kind) {
  if (!base64) return '';

  var settings = getSettings();
  var folderId = folderIdForKind_(settings, kind);
  if (!folderId) return '';

  var lower = (filename || '').toString().toLowerCase();
  var mimeType = lower.slice(-4) === '.png' ? 'image/png'
    : lower.slice(-5) === '.webp' ? 'image/webp'
    : 'image/jpeg';

  var blob = Utilities.newBlob(
    Utilities.base64Decode(base64),
    mimeType,
    filename || 'image.jpg'
  );

  var file = DriveApp.getFolderById(folderId).createFile(blob);
  file.setName((nameHint || 'image') + '_' + file.getId());

  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (shareErr) {
    // Some Workspace domains forbid link sharing by policy. The file is stored
    // either way; it just will not render until somebody opens it up by hand.
  }

  return 'https://drive.google.com/thumbnail?id=' + file.getId()
    + '&sz=w' + (width || 400);
}

/**
 * Upload an image on its own, outside any form submission — used by the website
 * admin for event covers and galleries.
 */
function handleUploadImage(data) {
  if (!contentSecretOk_(data)) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }
  try {
    var url = uploadImage_(
      data.base64,
      data.filename,
      data.nameHint || 'image',
      data.width || 1200,
      data.kind
    );
    if (!url) {
      return jsonResponse({
        success: false,
        error: 'No image data, or DRIVE_FOLDER is not set in Settings',
      });
    }
    return jsonResponse({ success: true, url: url });
  } catch (err) {
    return jsonResponse({ success: false, error: err.message });
  }
}

/* ============================================================
   WEBSITE CONTENT — events, articles, partners
   ============================================================
   The chapter website used to keep these in JSON files inside its own
   deployment. On Vercel that filesystem is read-only, so every save from the
   admin failed and nothing a board member typed survived. The records live
   here instead: the board can edit them in the spreadsheet directly, and the
   admin writes through this endpoint.

   Sheets, created on first use:
     "Events"    — Slug | Title | Start | End | Category | Location |
                   Cover | Summary | Description | Fienta URL | Gallery
     "Articles"  — Source URL | Title | Image | Summary | Tags | Added at
     "Partners"  — Slug | Name | Kind | URL | Logo | Summary | Since

   Guarded by the same PEOPLE_API_SECRET as the board list: the /exec URL is
   public, and write access to the chapter's content is not something to leave
   open to whoever finds it.
   ============================================================ */

var CONTENT_KINDS = {
  events: {
    sheet: 'Events',
    key: 'slug',
    titleField: 'title',
    fields: [
      { name: 'slug',        header: 'Slug',        aliases: ['Slug', 'ID'] },
      { name: 'title',       header: 'Title',       aliases: ['Title', 'Name'] },
      { name: 'start',       header: 'Start',       aliases: ['Start', 'Starts', 'Date'], datetime: true },
      { name: 'end',         header: 'End',         aliases: ['End', 'Ends'], datetime: true },
      { name: 'category',    header: 'Category',    aliases: ['Category'] },
      { name: 'location',    header: 'Location',    aliases: ['Location', 'Place'] },
      { name: 'cover',       header: 'Cover',       aliases: ['Cover', 'Cover image', 'Image'] },
      { name: 'summary',     header: 'Summary',     aliases: ['Summary'] },
      { name: 'description', header: 'Description', aliases: ['Description'] },
      { name: 'fientaUrl',   header: 'Fienta URL',  aliases: ['Fienta URL', 'Fienta', 'Ticket URL'] },
      { name: 'gallery',     header: 'Gallery',     aliases: ['Gallery', 'Photos'], list: true },
      // Written by syncEventFolders, not by the admin form: a save that does not
      // mention the folder keeps the one already in the row.
      { name: 'folder',      header: 'Folder',      aliases: ['Folder'], preserve: true }
    ]
  },
  articles: {
    sheet: 'Articles',
    key: 'sourceUrl',
    titleField: 'title',
    fields: [
      { name: 'sourceUrl', header: 'Source URL', aliases: ['Source URL', 'URL', 'Link'] },
      { name: 'title',     header: 'Title',      aliases: ['Title', 'Name'] },
      { name: 'image',     header: 'Image',      aliases: ['Image', 'Cover'] },
      { name: 'summary',   header: 'Summary',    aliases: ['Summary'] },
      { name: 'tags',      header: 'Tags',       aliases: ['Tags'], list: true },
      { name: 'addedAt',   header: 'Added at',   aliases: ['Added at', 'Added', 'Date'], date: true }
    ]
  },
  partners: {
    sheet: 'Partners',
    key: 'slug',
    titleField: 'name',
    fields: [
      { name: 'slug',    header: 'Slug',    aliases: ['Slug', 'ID'] },
      { name: 'name',    header: 'Name',    aliases: ['Name', 'Title'] },
      { name: 'kind',    header: 'Kind',    aliases: ['Kind', 'Type'] },
      { name: 'url',     header: 'URL',     aliases: ['URL', 'Website', 'Link'] },
      { name: 'logo',    header: 'Logo',    aliases: ['Logo', 'Image'] },
      { name: 'summary', header: 'Summary', aliases: ['Summary'] },
      { name: 'since',   header: 'Since',   aliases: ['Since', 'Partner since'], date: true }
    ]
  }
};

/** The content endpoints share the board list's secret — same trust boundary. */
function contentSecretOk_(data) {
  var expected = peopleSecret_();
  if (!expected) return false;
  return ((data && data.secret) || '').toString().trim() === expected;
}

/**
 * Read one kind, or all three at once.
 * POST { action: 'getContent', secret: '...', kind: 'events' (optional) }
 */
function handleGetContent(data) {
  if (!contentSecretOk_(data)) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }

  var kind = ((data && data.kind) || '').toString().trim();
  if (kind) {
    if (!CONTENT_KINDS[kind]) {
      return jsonResponse({ success: false, error: 'Unknown kind: ' + kind });
    }
    return jsonResponse({ success: true, items: readContent_(kind) });
  }

  return jsonResponse({
    success: true,
    events: readContent_('events'),
    articles: readContent_('articles'),
    partners: readContent_('partners')
  });
}

/**
 * Add or replace one record, matched on its key.
 * POST { action: 'saveContent', secret: '...', kind: 'events', item: {...} }
 */
function handleSaveContent(data) {
  if (!contentSecretOk_(data)) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }

  var spec = CONTENT_KINDS[((data && data.kind) || '').toString().trim()];
  if (!spec) {
    return jsonResponse({ success: false, error: 'Unknown kind' });
  }

  var item = data.item || {};
  var key = (item[spec.key] || '').toString().trim();
  if (!key) {
    return jsonResponse({ success: false, error: spec.key + ' is required' });
  }

  var sheet = ensureSheet_(spec.sheet, contentHeaders_(spec));
  var at = contentColumns_(sheet, spec);
  var rows = sheet.getDataRange().getValues();

  // Find the existing row by key, so a re-save edits instead of duplicating.
  var target = -1;
  for (var i = 1; i < rows.length; i++) {
    if (contentKeyOf_(spec, rows[i], at, i) === key) { target = i + 1; break; }
  }
  var replaced = target !== -1;

  var width = Math.max(sheet.getLastColumn(), 1);
  for (var f = 0; f < spec.fields.length; f++) {
    if (at[spec.fields[f].name] + 1 > width) width = at[spec.fields[f].name] + 1;
  }

  // Start from what is already in the row and overwrite only our own columns.
  // The board edits this sheet by hand, so sooner or later somebody adds a
  // column of their own — rebuilding the row from scratch would wipe it.
  var row = [];
  for (var c = 0; c < width; c++) {
    row[c] = replaced && rows[target - 1][c] !== undefined ? rows[target - 1][c] : '';
  }
  for (var g = 0; g < spec.fields.length; g++) {
    var field = spec.fields[g];
    var value = item[field.name];
    if (field.preserve && (value === undefined || value === null)) continue;
    row[at[field.name]] = field.list
      ? (value && value.length ? value.join(', ') : '')
      : (value === undefined || value === null ? '' : value.toString());
  }

  if (!replaced) target = sheet.getLastRow() + 1;

  // Dates and timestamps go in as plain text. Left as normal cells, Sheets
  // re-reads them as dates of its own: "2026-09-18T18:00:00+03:00" loses its
  // offset and the event moves by hours, and "2026-07-01" becomes midnight
  // local time, which read back anywhere west of here is the 30th of June.
  // Only our own date columns are reformatted; other people's are left alone.
  for (var h = 0; h < spec.fields.length; h++) {
    if (spec.fields[h].datetime || spec.fields[h].date) {
      sheet.getRange(target, at[spec.fields[h].name] + 1).setNumberFormat('@');
    }
  }
  sheet.getRange(target, 1, 1, row.length).setValues([row]);

  return jsonResponse({ success: true, key: key, replaced: replaced });
}

/**
 * Remove one record by key.
 * POST { action: 'deleteContent', secret: '...', kind: 'events', key: '...' }
 */
function handleDeleteContent(data) {
  if (!contentSecretOk_(data)) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }

  var spec = CONTENT_KINDS[((data && data.kind) || '').toString().trim()];
  if (!spec) {
    return jsonResponse({ success: false, error: 'Unknown kind' });
  }

  var key = ((data && data.key) || '').toString().trim();
  if (!key) {
    return jsonResponse({ success: false, error: 'key is required' });
  }

  var sheet = ensureSheet_(spec.sheet, contentHeaders_(spec));
  var at = contentColumns_(sheet, spec);
  var rows = sheet.getDataRange().getValues();

  for (var i = 1; i < rows.length; i++) {
    if (contentKeyOf_(spec, rows[i], at, i) === key) {
      sheet.deleteRow(i + 1);
      return jsonResponse({ success: true, deleted: key });
    }
  }
  return jsonResponse({ success: true, deleted: null });
}

function contentHeaders_(spec) {
  var headers = [];
  for (var i = 0; i < spec.fields.length; i++) headers.push(spec.fields[i].header);
  return headers;
}

/** Map every field to its column, adding any header the sheet does not have yet. */
function contentColumns_(sheet, spec) {
  var headers = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0];
  var at = {};
  for (var i = 0; i < spec.fields.length; i++) {
    var field = spec.fields[i];
    at[field.name] = ensureColumn_(sheet, headers, field.aliases, field.header);
  }
  return at;
}

/**
 * The key of a row. A record added through the admin always carries one, but a
 * board member adding a row by hand will not fill in a slug — so derive it from
 * the title rather than skipping the row and losing their work silently.
 */
function contentKeyOf_(spec, row, at, rowIndex) {
  var stored = (row[at[spec.key]] || '').toString().trim();
  if (stored) return stored;

  var title = (row[at[spec.titleField]] || '').toString().trim();
  if (!title) return '';
  // The key doubles as the page address for events and partners, so it has to
  // be an address-safe string, not the title itself.
  if (spec.key !== 'slug') return '';
  return slugify_(title) || ('item-' + hashOf_(title));
}

function slugify_(value) {
  return (value || '').toString().toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
}

/** Greek and Cyrillic titles slugify to nothing; they get a stable id instead. */
function hashOf_(value) {
  var hash = 5381;
  var text = (value || '').toString();
  for (var i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

function readContent_(kind) {
  var spec = CONTENT_KINDS[kind];
  if (!spec) return [];

  var sheet = ensureSheet_(spec.sheet, contentHeaders_(spec));
  var at = contentColumns_(sheet, spec);
  var rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return [];

  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var key = contentKeyOf_(spec, rows[i], at, i);
    if (!key) continue;

    var item = {};
    item[spec.key] = key;
    for (var f = 0; f < spec.fields.length; f++) {
      var field = spec.fields[f];
      if (field.name === spec.key) continue;
      var raw = rows[i][at[field.name]];
      if (field.list) {
        item[field.name] = splitList_(raw);
      } else if (field.datetime) {
        item[field.name] = formatDateTime_(raw);
      } else if (field.date) {
        item[field.name] = formatDate_(raw);
      } else {
        item[field.name] = (raw === undefined || raw === null) ? '' : raw.toString().trim();
      }
    }
    out.push(item);
  }
  return out;
}

function splitList_(value) {
  if (!value) return [];
  return value.toString().split(/[,\n]/)
    .map(function (part) { return part.trim(); })
    .filter(function (part) { return part.length > 0; });
}

/**
 * Event times carry a timezone offset ("2026-09-18T18:00:00+03:00") and must
 * keep it. Text written by the admin is passed through untouched; a cell
 * somebody typed a date into comes back in the spreadsheet's own timezone,
 * which is the timezone they meant.
 */
function formatDateTime_(value) {
  if (!value) return '';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    var tz = sheetZone_();
    return Utilities.formatDate(value, tz, "yyyy-MM-dd'T'HH:mm:ssXXX");
  }
  return value.toString().trim();
}

/* ============================================================
   EVENT PLAN AND EVENT FOLDERS
   ============================================================
   The events director keeps the season's plan in the "Event plan" tab — the
   same columns as the Excel it started as (ICF_Cyprus_Events_2026_2027). The
   website reads it directly. There is no status column; the Date decides:
     "20 Oct 2026"               an event, on the site in full
     "9–10 Oct 2026"             an event over two days
     "Oct 2026"                  planned for that month: a dimmed line
     "Spring 2027", "2026/27 — TBC", anything else   not on the site yet
   "Status / Notes" is the director's own and never shown. "Category" is
   partner / members / blank (for everyone); partner events get their own
   section on the site. "Summary", "Description" and "Tickets / link" (Fienta,
   or a partner's event page) are what the event page says.

   Since 29 Sep 2026 this tab is the only list of events, past ones included.
   The old "Events" tab, filled by the website admin, was folded into it once
   by migrateEventsToPlan and renamed "Events (old)".

   Every event the site shows gets a folder on the chapter's Drive:

     Website / Events / 2026-10-20 Breakfast with a Board Member — Limassol /
       Cover/          one image; the newest one wins
       Photos/         the gallery, in file-name order
       Testimonials    a Google Doc, quotes and YouTube links

   Whoever runs the event drops files there and the site picks them up. The
   folder is tied to its row by the link in the "Folder" column, not by name,
   so a renamed or re-dated event keeps its folder (and the folder is renamed
   to match).

   Walking Drive takes a second or more per event — far too slow to do while
   a visitor waits. syncEventFolders runs on a timer instead (installEventSync
   sets it up) and writes what it finds into the "Event media" tab, which
   getEventPlan then reads in one go.

   Everything in Cover and Photos is opened "anyone with the link": the site
   cannot show a picture it is not allowed to fetch. So these folders are for
   material meant to be public, and nothing else.
   ============================================================ */

var EVENT_PLAN_SHEET = 'Event plan';
var EVENT_PLAN_COLUMNS = {
  date:       { header: 'Date',              aliases: ['Date'] },
  time:       { header: 'Time',              aliases: ['Time'] },
  title:      { header: 'Event',             aliases: ['Event', 'Event / Topic', 'Topic', 'Title'] },
  speaker:    { header: 'Speaker / Host',    aliases: ['Speaker / Host', 'Speaker', 'Host'] },
  location:   { header: 'Format / Location', aliases: ['Format / Location', 'Location', 'Format'] },
  notes:      { header: 'Status / Notes',    aliases: ['Status / Notes', 'Notes', 'Status'] },
  category:   { header: 'Category',          aliases: ['Category', 'Type'] },
  summary:    { header: 'Summary',           aliases: ['Summary'] },
  description:{ header: 'Description',       aliases: ['Description'] },
  link:       { header: 'Tickets / link',    aliases: ['Tickets / link', 'Tickets', 'Fienta URL', 'Fienta', 'Link'] },
  alwaysShow: { header: 'Always show',       aliases: ['Always show'] },
  folder:     { header: 'Folder',            aliases: ['Folder'] }
};
var EVENT_MEDIA_SHEET = 'Event media';
// "Event" is the folder's name — date and title — so a person reading the tab
// can tell which row is which. The script itself goes by Folder ID.
var EVENT_MEDIA_HEADERS = ['Event', 'Folder ID', 'Cover', 'Cover folder ID', 'Photos', 'Testimonials', 'Testimonials updated', 'Synced at'];

var PLAN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

var TESTIMONIALS_TEMPLATE = [
  '# Testimonials for this event. Lines starting with # are not published.',
  '# One testimonial per block, blocks separated by an empty line.',
  '# The last line of a block is the person: a dash, the name, a comma, the role.',
  '# A block whose text is a YouTube link becomes a video.',
  '# Put a testimonial here only if the person agreed to have it published.',
  '#',
  '# Example:',
  '# The best two hours of my month.',
  '# — Maria Georgiou, PCC',
  ''
].join('\n');

function planMonth_(name) {
  var index = PLAN_MONTHS.indexOf((name || '').toString().toLowerCase().slice(0, 3));
  return index === -1 ? '' : (index < 9 ? '0' : '') + (index + 1);
}

function pad2_(n) {
  return (Number(n) < 10 ? '0' : '') + Number(n);
}

/**
 * What the Date cell says: { date, endDate, month }, each "" when absent.
 *
 *   "20 Oct 2026"          → date 2026-10-20
 *   "9–10 Oct 2026"        → date 2026-10-09, endDate 2026-10-10
 *   "30 Oct – 1 Nov 2026"  → date 2026-10-30, endDate 2026-11-01
 *   "Oct 2026"             → month 2026-10
 *   "Spring 2027"          → nothing: not on the site yet
 *
 * Sheets may have turned the text into a real date on paste. A date typed
 * with a day is taken as it is; "Oct 2026" converted to 1 October keeps only
 * its month — the display value tells the two apart.
 */
function planWhen_(value, shown) {
  var none = { date: '', endDate: '', month: '' };
  var text = (shown || '').toString().trim().replace(/\s+/g, ' ');

  if (Object.prototype.toString.call(value) === '[object Date]') {
    var iso = formatDate_(value);
    if (!iso) return none;
    if (/^[a-z]+\.? \d{4}$/i.test(text)) return { date: '', endDate: '', month: iso.slice(0, 7) };
    return { date: iso, endDate: '', month: '' };
  }

  var m;
  if ((m = text.match(/^(\d{4})-(\d{2})-(\d{2})$/))) {
    return { date: text, endDate: '', month: '' };
  }
  if ((m = text.match(/^(\d{1,2}) ?[–—-] ?(\d{1,2}) ([a-z]+)\.? (\d{4})$/i)) && planMonth_(m[3])) {
    var mm = planMonth_(m[3]);
    return { date: m[4] + '-' + mm + '-' + pad2_(m[1]), endDate: m[4] + '-' + mm + '-' + pad2_(m[2]), month: '' };
  }
  if ((m = text.match(/^(\d{1,2}) ([a-z]+)\.? ?[–—-] ?(\d{1,2}) ([a-z]+)\.? (\d{4})$/i)) && planMonth_(m[2]) && planMonth_(m[4])) {
    var startYear = Number(m[5]) - (planMonth_(m[2]) > planMonth_(m[4]) ? 1 : 0);
    return {
      date: startYear + '-' + planMonth_(m[2]) + '-' + pad2_(m[1]),
      endDate: m[5] + '-' + planMonth_(m[4]) + '-' + pad2_(m[3]),
      month: ''
    };
  }
  if ((m = text.match(/^(\d{1,2}) ([a-z]+)\.? (\d{4})$/i)) && planMonth_(m[2])) {
    return { date: m[3] + '-' + planMonth_(m[2]) + '-' + pad2_(m[1]), endDate: '', month: '' };
  }
  if ((m = text.match(/^([a-z]+)\.? (\d{4})$/i)) && planMonth_(m[1])) {
    return { date: '', endDate: '', month: m[2] + '-' + planMonth_(m[1]) };
  }
  return none;
}

function planColumns_(sheet) {
  var headers = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0];
  var at = {};
  for (var name in EVENT_PLAN_COLUMNS) {
    var spec = EVENT_PLAN_COLUMNS[name];
    at[name] = ensureColumn_(sheet, headers, spec.aliases, spec.header);
  }
  return at;
}

/**
 * Put the plan's columns in their intended order. New columns are appended at
 * the far right when they first appear, which leaves Category after Folder and
 * so on; this moves each one into place. Columns somebody added of their own
 * drift to the right, untouched.
 */
function orderPlanColumns_(sheet) {
  var names = Object.keys(EVENT_PLAN_COLUMNS);
  for (var target = 0; target < names.length; target++) {
    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var current = columnIndex_(headers, EVENT_PLAN_COLUMNS[names[target]].aliases);
    if (current === -1 || current === target) continue;
    sheet.moveColumns(sheet.getRange(1, current + 1, sheet.getMaxRows(), 1), target + 1);
  }
}

function planSheet_() {
  var headers = [];
  for (var name in EVENT_PLAN_COLUMNS) headers.push(EVENT_PLAN_COLUMNS[name].header);
  var isNew = !sheetFor_(EVENT_PLAN_SHEET);
  var sheet = ensureSheet_(EVENT_PLAN_SHEET, headers);
  // Date and Time stay text, so a pasted "Oct 2026" is not turned into the
  // 1st of October. planWhen_ copes if it is, but text is what was meant.
  if (isNew) sheet.getRange('A:B').setNumberFormat('@');
  return sheet;
}

/**
 * The plan's rows that go on the site — those with a day or at least a month.
 *
 * Time is read as displayed, not as a value: Sheets stores "18:30" as a date
 * in December 1899, and formatting that in Europe/Nicosia runs into the
 * city's pre-1900 local mean time — "18:30" comes back as "18:43".
 */
function readEventPlan_() {
  var sheet = planSheet_();
  var at = planColumns_(sheet);
  var range = sheet.getDataRange();
  var values = range.getValues();
  var shown = range.getDisplayValues();
  var out = [];
  for (var i = 1; i < values.length; i++) {
    var title = (values[i][at.title] || '').toString().trim();
    if (!title) continue;
    var when = planWhen_(values[i][at.date], shown[i][at.date]);
    if (!when.date && !when.month) continue;
    var always = values[i][at.alwaysShow];
    out.push({
      date: when.date,
      endDate: when.endDate,
      month: when.month,
      time: (shown[i][at.time] || '').toString().trim(),
      title: title,
      speaker: (values[i][at.speaker] || '').toString().trim(),
      location: (values[i][at.location] || '').toString().trim(),
      category: (values[i][at.category] || '').toString().trim(),
      summary: (values[i][at.summary] || '').toString().trim(),
      description: (values[i][at.description] || '').toString().trim(),
      link: (values[i][at.link] || '').toString().trim(),
      alwaysShow: always === true || /^(yes|y|true|x|✓|✔)$/i.test((always || '').toString().trim()),
      folderId: parseDriveFolderId((values[i][at.folder] || '').toString().trim()),
      row: i + 1
    });
  }
  return out;
}

/**
 * Folder ID → { cover, coverFolder, photos[], testimonials } from the last sync. Columns
 * are found by header, so the tab written before the "Event" column existed
 * still reads.
 */
function readEventMedia_() {
  var sheet = ensureSheet_(EVENT_MEDIA_SHEET, EVENT_MEDIA_HEADERS);
  var rows = sheet.getDataRange().getValues();
  var media = {};
  if (rows.length < 2) return media;
  var h = rows[0];
  var col = {
    id: columnIndex_(h, ['Folder ID']),
    cover: columnIndex_(h, ['Cover']),
    coverFolder: columnIndex_(h, ['Cover folder ID']),
    photos: columnIndex_(h, ['Photos']),
    text: columnIndex_(h, ['Testimonials']),
    updated: columnIndex_(h, ['Testimonials updated'])
  };
  if (col.id === -1) return media;
  var cell = function (row, index) {
    return index === -1 ? '' : (row[index] === undefined || row[index] === null ? '' : row[index].toString());
  };
  for (var i = 1; i < rows.length; i++) {
    var id = cell(rows[i], col.id).trim();
    if (!id) continue;
    media[id] = {
      cover: cell(rows[i], col.cover).trim(),
      coverFolder: cell(rows[i], col.coverFolder).trim(),
      photos: splitList_(cell(rows[i], col.photos)),
      testimonials: cell(rows[i], col.text),
      testimonialsUpdated: cell(rows[i], col.updated)
    };
  }
  return media;
}

/**
 * POST { action: 'getEventPlan', secret: '...' }
 * → { plan: [...], media: { <folder id>: { cover, coverFolder, photos, testimonials } } }
 */
function handleGetEventPlan(data) {
  if (!contentSecretOk_(data)) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }
  var plan = readEventPlan_().map(function (row) { delete row.row; return row; });
  var media = readEventMedia_();
  for (var id in media) delete media[id].testimonialsUpdated;
  return jsonResponse({ success: true, version: SCRIPT_VERSION, plan: plan, media: media });
}

/** POST { action: 'syncEventFolders', secret: '...' } — the timer's job, on demand. */
function handleSyncEventFolders(data) {
  if (!contentSecretOk_(data)) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }
  try {
    return jsonResponse({ success: true, result: syncEventFolders() });
  } catch (err) {
    return jsonResponse({ success: false, error: err.message });
  }
}

/**
 * Run once from the editor (select installEventSync, press Run, allow access).
 * Replaces any earlier timer, so running it twice does no harm.
 */
function installEventSync() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'syncEventFolders') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('syncEventFolders').timeBased().everyMinutes(30).create();
  return syncEventFolders();
}

/**
 * Where the event folders live: DRIVE_FOLDER_EVENTS if set, otherwise an
 * "Events" folder next to the event covers — Website/Events on the chapter's
 * Drive. Found or made once, then remembered.
 */
function eventsRootFolder_(settings) {
  if (settings.DRIVE_FOLDER_EVENTS_ID) {
    return DriveApp.getFolderById(settings.DRIVE_FOLDER_EVENTS_ID);
  }
  var props = PropertiesService.getScriptProperties();
  var remembered = props.getProperty('EVENTS_ROOT_FOLDER_ID');
  if (remembered) {
    try {
      var known = DriveApp.getFolderById(remembered);
      if (!known.isTrashed()) return known;
    } catch (gone) { /* deleted — make a new one below */ }
  }
  var anchorId = settings.DRIVE_FOLDER_EVENT_COVERS_ID || settings.DRIVE_FOLDER_ID;
  var parents = DriveApp.getFolderById(anchorId).getParents();
  var parent = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  var found = parent.getFoldersByName('Events');
  var root = found.hasNext() ? found.next() : parent.createFolder('Events');
  props.setProperty('EVENTS_ROOT_FOLDER_ID', root.getId());
  return root;
}

/**
 * POST { action: 'saveEventCover', secret, folderId, filename, base64 }
 * → { saved: true } or { saved: false, reason: 'already there' }.
 * Puts one picture into an event folder's Cover, as the script's owner (info@),
 * so the chapter owns it. Only folders inside the events root are accepted, and
 * a file of the same name already in Cover is left alone — a retry after a lost
 * answer must not make a second copy.
 */
function handleSaveEventCover(data) {
  if (!contentSecretOk_(data)) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }
  try {
    return jsonResponse(saveEventCover_(data));
  } catch (err) {
    return jsonResponse({ success: false, error: err.message });
  }
}

function saveEventCover_(data) {
  var filename = ((data && data.filename) || '').toString().trim();
  var base64 = ((data && data.base64) || '').toString();
  var type = /\.png$/i.test(filename) ? 'image/png' : /\.jpe?g$/i.test(filename) ? 'image/jpeg' : '';
  if (!type || !base64) throw new Error('Need a .jpg or .png filename and the picture');

  var rootId = PropertiesService.getScriptProperties().getProperty('EVENTS_ROOT_FOLDER_ID');
  var folder = DriveApp.getFolderById(((data && data.folderId) || '').toString().trim());
  var inside = false;
  for (var parents = folder.getParents(); parents.hasNext();) {
    if (parents.next().getId() === rootId) inside = true;
  }
  if (!rootId || !inside) throw new Error('Not an event folder');

  var cover = childFolder_(folder, 'Cover');
  for (var same = cover.getFilesByName(filename); same.hasNext();) {
    if (!same.next().isTrashed()) return { success: true, saved: false, reason: 'already there' };
  }
  cover.createFile(Utilities.newBlob(Utilities.base64Decode(base64), type, filename));
  return { success: true, saved: true };
}

function childFolder_(parent, name) {
  var found = parent.getFoldersByName(name);
  return found.hasNext() ? found.next() : parent.createFolder(name);
}

function testimonialsDoc_(folder) {
  var found = folder.getFilesByName('Testimonials');
  while (found.hasNext()) {
    var file = found.next();
    if (file.getMimeType() === MimeType.GOOGLE_DOCS && !file.isTrashed()) return file;
  }
  var doc = DocumentApp.create('Testimonials');
  doc.getBody().setText(TESTIMONIALS_TEMPLATE);
  doc.saveAndClose();
  var created = DriveApp.getFileById(doc.getId());
  created.moveTo(folder);
  return created;
}

/**
 * The folder behind `currentId`, or a new one. `rename` keeps the folder name
 * in step with the plan; an event that shares a plan row's folder leaves the
 * name to the plan.
 */
function ensureEventFolder_(root, currentId, name, rename) {
  var folder = null;
  if (currentId) {
    try {
      folder = DriveApp.getFolderById(currentId);
      if (folder.isTrashed()) folder = null;
    } catch (gone) {
      folder = null;
    }
  }
  if (!folder) {
    folder = root.createFolder(name);
  } else if (rename && folder.getName() !== name) {
    folder.setName(name);
  }
  return folder;
}

function publicImages_(folder) {
  var files = [];
  var it = folder.getFiles();
  while (it.hasNext()) {
    var file = it.next();
    if (file.isTrashed() || file.getMimeType().indexOf('image/') !== 0) continue;
    try {
      if (file.getSharingAccess() !== DriveApp.Access.ANYONE_WITH_LINK) {
        file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      }
    } catch (shareErr) { /* shown once somebody opens it by hand */ }
    files.push(file);
  }
  return files;
}

function driveImageUrl_(file) {
  return 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w1600';
}

/**
 * Read one event folder. The Testimonials doc is opened only when it changed
 * since the last sync — opening a Doc is the slowest step here.
 */
function collectEventMedia_(folder, previous) {
  var coverFolder = childFolder_(folder, 'Cover');
  var covers = publicImages_(coverFolder);
  covers.sort(function (a, b) { return b.getLastUpdated() - a.getLastUpdated(); });

  var photos = publicImages_(childFolder_(folder, 'Photos'));
  photos.sort(function (a, b) { return a.getName() < b.getName() ? -1 : a.getName() > b.getName() ? 1 : 0; });

  var doc = testimonialsDoc_(folder);
  var updated = doc.getLastUpdated().toISOString();
  var text = previous && previous.testimonialsUpdated === updated
    ? previous.testimonials
    : DocumentApp.openById(doc.getId()).getBody().getText();

  return {
    cover: covers.length ? driveImageUrl_(covers[0]) : '',
    coverFolder: coverFolder.getId(),   // the admin desk's "Cover" button opens it
    photos: photos.map(driveImageUrl_),
    testimonials: text,
    testimonialsUpdated: updated
  };
}

/**
 * Give every shown event a folder and record what is in them. Runs on the
 * timer; also callable by hand from the editor.
 */
function syncEventFolders() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { skipped: 'another sync is running' };
  try {
    var root = eventsRootFolder_(getSettings());
    var previous = readEventMedia_();
    var folders = {};      // folder id → Folder

    // 1. The plan — every event, past and upcoming. Rows own their folders.
    var plan = planSheet_();
    var planAt = planColumns_(plan);
    var rows = readEventPlan_();
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var folder = ensureEventFolder_(root, r.folderId, (r.date || r.month) + ' ' + r.title, true);
      if (folder.getId() !== r.folderId) {
        plan.getRange(r.row, planAt.folder + 1).setValue(folder.getUrl());
      }
      folders[folder.getId()] = folder;
    }

    // 2. What is in each folder.
    var out = [];
    var now = new Date().toISOString();
    for (var id in folders) {
      var m = collectEventMedia_(folders[id], previous[id]);
      out.push([folders[id].getName(), id, m.cover, m.coverFolder, m.photos.join(', '), m.testimonials, m.testimonialsUpdated, now]);
    }
    // In date order: every folder name starts with its date.
    out.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
    var media = ensureSheet_(EVENT_MEDIA_SHEET, EVENT_MEDIA_HEADERS);
    // The whole tab is the script's: rewrite the headers too, so an older
    // layout is brought up to date rather than read with columns shifted.
    var width = Math.max(media.getLastColumn(), EVENT_MEDIA_HEADERS.length);
    media.getRange(1, 1, Math.max(media.getLastRow(), 1), width).clearContent();
    media.getRange(1, 1, 1, EVENT_MEDIA_HEADERS.length).setValues([EVENT_MEDIA_HEADERS]).setFontWeight('bold');
    if (out.length) {
      media.getRange(2, 1, out.length, EVENT_MEDIA_HEADERS.length).setNumberFormat('@').setValues(out);
    }
    return { events: out.length, at: now };
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================
   ONE-OFF: FOLD THE OLD "Events" TAB INTO THE PLAN (29 Sep 2026)
   ============================================================
   Before the plan, events were added through the website admin into an
   "Events" tab. The owner decided the plan is the only list. This moves each
   of those rows into the plan — merged into a plan row with the same title
   and date, or added as a new one — moves the cover and photos uploaded
   through the admin into the event's folder, and renames the tab
   "Events (old)" so nothing is lost before somebody has checked.

   Safe to run again: with no "Events" tab left it does nothing.
   ============================================================ */

function handleMigrateEventsToPlan(data) {
  if (!contentSecretOk_(data)) {
    return jsonResponse({ success: false, error: 'Forbidden' });
  }
  try {
    var result = migrateEventsToPlan();
    result.sync = syncEventFolders();
    return jsonResponse({ success: true, result: result });
  } catch (err) {
    return jsonResponse({ success: false, error: err.message });
  }
}

function migrateEventsToPlan() {
  var book = bookFor_('Events');
  var old = book.getSheetByName('Events');
  var plan = planSheet_();
  planColumns_(plan);
  orderPlanColumns_(plan);
  var at = planColumns_(plan);
  if (!old) return { migrated: 0, note: 'no Events tab' };

  var spec = CONTENT_KINDS.events;
  var oldAt = contentColumns_(old, spec);
  var rows = old.getDataRange().getValues();
  var width = plan.getLastColumn();
  var planValues = plan.getDataRange().getValues();
  var planShown = plan.getDataRange().getDisplayValues();
  var root = eventsRootFolder_(getSettings());
  var report = [];

  for (var i = 1; i < rows.length; i++) {
    var title = (rows[i][oldAt.title] || '').toString().trim();
    if (!title) continue;
    var start = formatDateTime_(rows[i][oldAt.start]);
    var end = formatDateTime_(rows[i][oldAt.end]);
    var day = start.slice(0, 10);
    var time = start.length >= 16 ? start.slice(11, 16) : '';
    if (time && end.slice(0, 10) === day && end.length >= 16) time += '–' + end.slice(11, 16);

    var fields = {
      date: planDateText_(day),
      time: time || 'TBC',
      title: title,
      location: (rows[i][oldAt.location] || '').toString().trim(),
      category: (rows[i][oldAt.category] || '').toString().trim(),
      summary: (rows[i][oldAt.summary] || '').toString().trim(),
      description: (rows[i][oldAt.description] || '').toString().trim(),
      link: (rows[i][oldAt.fientaUrl] || '').toString().trim(),
      folder: (rows[i][oldAt.folder] || '').toString().trim(),
      notes: 'Moved from the Events tab, 29 Sep 2026'
    };

    // The same event already in the plan: fill its blanks, keep what is there.
    var target = -1;
    for (var p = 1; p < planValues.length; p++) {
      var when = planWhen_(planValues[p][at.date], planShown[p][at.date]);
      var sameTitle = slugify_(planValues[p][at.title]) === slugify_(title);
      if (sameTitle && when.date === day) { target = p; break; }
    }

    var row;
    if (target !== -1) {
      row = planValues[target].slice();
      while (row.length < width) row.push('');
      for (var name in fields) {
        if (name === 'notes' || name === 'date' || name === 'time' || name === 'title') continue;
        if (!(row[at[name]] || '').toString().trim()) row[at[name]] = fields[name];
      }
      plan.getRange(target + 1, 1, 1, width).setValues([row]);
    } else {
      row = [];
      for (var c = 0; c < width; c++) row.push('');
      for (var key in fields) row[at[key]] = fields[key];
      var line = plan.getLastRow() + 1;
      plan.getRange(line, 1, 1, 2).setNumberFormat('@');
      plan.getRange(line, 1, 1, width).setValues([row]);
      planValues.push(row);
      planShown.push(row.map(function (v) { return (v || '').toString(); }));
    }

    // Pictures uploaded through the admin move into the event's folder.
    // Into the folder the plan row ends up with — the plan's own, when the
    // event was already there.
    var moved = 0;
    var folderId = parseDriveFolderId((row[at.folder] || '').toString().trim());
    if (folderId) {
      var folder = ensureEventFolder_(root, folderId, (day || 'TBC') + ' ' + title, false);
      moved += moveDriveImages_([rows[i][oldAt.cover]], childFolder_(folder, 'Cover'));
      moved += moveDriveImages_(splitList_(rows[i][oldAt.gallery]), childFolder_(folder, 'Photos'));
    }
    report.push(title + (target !== -1 ? ' (merged)' : ' (added)') + (moved ? ', ' + moved + ' pictures moved' : ''));
  }

  var name = book.getSheetByName('Events (old)')
    ? 'Events (old ' + Utilities.formatDate(new Date(), 'Asia/Nicosia', 'yyyy-MM-dd HH:mm') + ')'
    : 'Events (old)';
  old.setName(name);
  return { migrated: report.length, rows: report, renamedTo: name };
}

/** "2026-09-18" → "18 Sep 2026", the way the plan writes dates. */
function planDateText_(iso) {
  var m = (iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  var name = PLAN_MONTHS[Number(m[2]) - 1];
  return Number(m[3]) + ' ' + name.charAt(0).toUpperCase() + name.slice(1) + ' ' + m[1];
}

/** Move the Drive files behind these image links into `folder`. Other links are skipped. */
function moveDriveImages_(urls, folder) {
  var moved = 0;
  for (var i = 0; i < urls.length; i++) {
    var match = (urls[i] || '').toString().match(/(?:[?&]id=|\/file\/d\/|\/d\/)([A-Za-z0-9_-]{10,})/);
    if (!match) continue;
    try {
      DriveApp.getFileById(match[1]).moveTo(folder);
      moved++;
    } catch (err) { /* not ours, or gone — leave it */ }
  }
  return moved;
}

// ==================== PROJECTS (site BACKLOG #57) ====================

/*
   Coaching projects with partner organisations — the first is WIT Cyprus.
   One file, *Projects*, in the Data folder, with three tabs:
     Projects         one row per project; the lead fills it in
     Project coaches  who asked to take part; the lead accepts and sets places
     Matches          one row per participant and her coach
   In stage 1 the lead runs the project in this file: accepting a coach is
   one cell, changing a coach (an exception) is editing one Matches row.

   A participant pays first (a Fienta ticket), then chooses her coach in the
   registry's project mode. Her ticket is checked in Fienta here, so the
   check cannot be skipped by calling this script directly, and the ticket is
   marked used. A project without a Fienta event is free: no ticket asked.

   "Fienta event ID" also takes two words in place of a number:
     manual   tickets sold in a partner's Fienta — the lead checks each number by hand
     codes    a gift project: every guest holds a printed certificate with a code of
              its own; the codes are listed in the Codes tab, and each works once
*/
var PROJECT_TABS = {
  'Projects': ['Slug', 'Name', 'Partner', 'Lead name', 'Lead email', 'Status', 'Fienta event ID',
    'Sessions', 'Session minutes', 'Places per coach', 'Description'],
  'Project coaches': ['Project', 'Coach email', 'Coach name', 'Status', 'Places', 'Joined at'],
  'Matches': ['Project', 'Ticket', 'Participant name', 'Participant email', 'Coach email',
    'Coach name', 'Chosen at', 'Consent', 'Status', 'Notes'],
  'Codes': ['Project', 'Code', 'Notes'],
};
var PROJECT_PLACES_TAB = 'Project places';

var projectsBook__ = null;

/** The Projects file, or null before setupProjects has run. */
function projectsBook_() {
  if (projectsBook__) return projectsBook__;
  var id = PropertiesService.getScriptProperties().getProperty('PROJECTS_FILE');
  if (!id) return null;
  projectsBook__ = SpreadsheetApp.openById(id);
  return projectsBook__;
}

/**
 * Run ONCE from the editor (select setupProjects, press Run). Makes the
 * Projects file in the Data folder with its three tabs and a draft WIT Cyprus
 * row, and adds its edit trigger. Running it again only adds missing tabs.
 */
function setupProjects() {
  var props = PropertiesService.getScriptProperties();
  var book = projectsBook_();
  if (!book) {
    var registryId = props.getProperty('DATA_FILE_REGISTRY');
    if (!registryId) throw new Error('DATA_FILE_REGISTRY is not set: run setupDataFiles first');
    var folder = DriveApp.getFileById(registryId).getParents().next();
    book = SpreadsheetApp.create('Projects');
    book.setSpreadsheetTimeZone(sheetZone_());
    DriveApp.getFileById(book.getId()).moveTo(folder);
    props.setProperty('PROJECTS_FILE', book.getId());
    projectsBook__ = book;
  }
  var blank = book.getSheets().length === 1 && book.getSheets()[0].getLastRow() === 0
    ? book.getSheets()[0] : null;
  for (var tab in PROJECT_TABS) {
    if (book.getSheetByName(tab)) continue;
    var sheet = book.insertSheet(tab);
    sheet.getRange(1, 1, 1, PROJECT_TABS[tab].length).setValues([PROJECT_TABS[tab]]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    if (tab === 'Projects') {
      sheet.appendRow(['wit', 'Coaching with WIT Cyprus', 'WIT Cyprus', 'Aleksandra Lipchanskaya', '',
        'draft', '', 3, 60, 3, '']);
    }
  }
  if (blank) book.deleteSheet(blank);
  if (props.getProperty('CATALOGUE_FILE')) installCatalogueTriggers_();
  publishProjectPlaces_();
  var report = { PROJECTS_FILE: book.getId(), url: book.getUrl() };
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}

/** A tab as objects keyed by header, each with its sheet row number in `_row`. */
function readTable_(tab) {
  var book = projectsBook_();
  var sheet = book && book.getSheetByName(tab);
  if (!sheet) return { sheet: null, headers: PROJECT_TABS[tab], rows: [] };
  var values = sheet.getDataRange().getValues();
  var headers = (values[0] || []).map(function (h) { return (h || '').toString().trim(); });
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var row = { _row: i + 1 };
    headers.forEach(function (h, j) {
      var v = values[i][j];
      row[h] = v === null || v === undefined ? '' : v instanceof Date ? v : v.toString().trim();
    });
    rows.push(row);
  }
  return { sheet: sheet, headers: headers, rows: rows };
}

/** Appends an object as a row, in the tab's own column order. */
function appendObject_(table, obj) {
  table.sheet.appendRow(table.headers.map(function (h) { return obj[h] === undefined ? '' : obj[h]; }));
}

var lower_ = function (v) { return (v || '').toString().trim().toLowerCase(); };

function findProject_(slug) {
  return readTable_('Projects').rows.filter(function (p) { return lower_(p.Slug) === lower_(slug); })[0] || null;
}

/** What the choice page asks a participant for: 'fienta' (a ticket number), 'code' (a certificate code) or 'none'. */
function ticketKind_(project) {
  var eventId = lower_(project['Fienta event ID']);
  return !eventId ? 'none' : eventId === 'codes' ? 'code' : 'fienta';
}

/** Whether this code is on the project's list in the Codes tab. */
function codeIssued_(project, code) {
  return readTable_('Codes').rows.some(function (c) {
    return lower_(c.Project) === lower_(project.Slug) && lower_(c.Code) === lower_(code);
  });
}

/** A match that holds a place: anything but cancelled or replaced. */
function matchCounts_(row) {
  var s = lower_(row.Status);
  return s !== 'cancelled' && s !== 'replaced';
}

/** Accepted coaches of a project with places left, from the three tabs. */
function projectPlaces_(project, coaches, matches) {
  var byDefault = Number(project['Places per coach']) || 0;
  return coaches
    .filter(function (c) { return lower_(c.Project) === lower_(project.Slug) && lower_(c.Status) === 'accepted'; })
    .map(function (c) {
      var places = c.Places === '' ? byDefault : Number(c.Places) || 0;
      var taken = matches.filter(function (m) {
        return lower_(m.Project) === lower_(project.Slug) && lower_(m['Coach email']) === lower_(c['Coach email'])
          && matchCounts_(m);
      }).length;
      return { email: lower_(c['Coach email']), name: c['Coach name'], placesLeft: Math.max(0, places - taken), taken: taken };
    });
}

/**
 * Writes every project's coaches, places left and clients taken (the page orders
 * coaches by it and does not show it) into the open catalogue
 * file's second tab, so the registry's project mode reads them as fast as
 * the catalogue itself. Only slugs, coach emails (already on the cards) and
 * numbers — nothing about participants.
 */
function publishProjectPlaces_() {
  var id = PropertiesService.getScriptProperties().getProperty('CATALOGUE_FILE');
  if (!id || !projectsBook_()) return 'no file';
  var projects = readTable_('Projects').rows;
  var coaches = readTable_('Project coaches').rows;
  var matches = readTable_('Matches').rows;
  var table = [['Project', 'Project name', 'Project status', 'Coach email', 'Places left', 'Taken', 'Ticket kind']];
  projects.forEach(function (p) {
    if (!p.Slug) return;
    var accepted = projectPlaces_(p, coaches, matches);
    // No coaches accepted yet: one row, so the page still knows the project.
    var kind = ticketKind_(p);
    if (!accepted.length) table.push([lower_(p.Slug), p.Name, lower_(p.Status), '', '0', '0', kind]);
    accepted.forEach(function (c) {
      table.push([lower_(p.Slug), p.Name, lower_(p.Status), c.email, String(c.placesLeft), String(c.taken), kind]);
    });
  });
  var book = SpreadsheetApp.openById(id);
  var sheet = book.getSheetByName(PROJECT_PLACES_TAB) || book.insertSheet(PROJECT_PLACES_TAB);
  if (!catalogueChanged_(sheet.getDataRange().getDisplayValues(), table)) return 'unchanged';
  sheet.clearContents();
  sheet.getRange(1, 1, table.length, table[0].length).setNumberFormat('@').setValues(table);
  return 'written ' + (table.length - 1);
}

/*
   An approved coach in the registry, by email; null otherwise. The email
   returned is always the registry one: Project coaches matches it to the card.

   Some coaches registered with another address than the one ICF has, and type
   the ICF one. Then the Members sheet speaks for them: that member's Member ID
   in the Submissions "Member ID" column, else the same name on exactly one
   approved registry row.
*/
function registryCoach_(email) {
  var sheet = sheetFor_('Submissions');
  if (!sheet) return null;
  var values = sheet.getDataRange().getValues();
  var headers = values[0].map(function (h) { return (h || '').toString().trim(); });
  var statusAt = columnIndex_(headers, ['Status']);
  var nameAt = columnIndex_(headers, ['Name']);
  var emailAt = columnIndex_(headers, ['Email', 'E-mail']);
  var idAt = columnIndex_(headers, ['Member ID']);
  var approved = [];
  for (var i = 1; i < values.length; i++) {
    var status = statusAt === -1 ? '' : lower_(values[i][statusAt]);
    if (status && status !== 'approved') continue;
    approved.push({
      name: (values[i][nameAt] || '').toString().trim(),
      email: lower_(values[i][emailAt]),
      memberId: idAt === -1 ? '' : (values[i][idAt] || '').toString().trim().replace(/\.0+$/, ''),
    });
  }
  var pick = function (c) { return c ? { name: c.name, email: c.email } : null; };
  var direct = approved.filter(function (c) { return c.email === lower_(email); })[0];
  if (direct) return pick(direct);

  var member = readRoster_().filter(function (r) { return r.email === lower_(email) && lower_(r.status) !== 'left'; })[0];
  if (!member) return null;
  if (member.memberId) {
    var byId = approved.filter(function (c) { return c.memberId === member.memberId; })[0];
    if (byId) return pick(byId);
  }
  var key = function (n) { return lower_(n).replace(/\s+/g, ' '); };
  var byName = member.name ? approved.filter(function (c) { return key(c.name) === key(member.name); }) : [];
  return byName.length === 1 ? pick(byName[0]) : null;
}

/** Where a project's letters go back to: its lead, else the chapter's reply-to. */
function leadEmail_(project) {
  return (project['Lead email'] || '').toString().trim() || getSettings().REPLY_TO;
}

/**
 * POST { action: 'joinProject', project, email, places } — a coach asks to take part
 * and says how many participants they can take (1 to 5; anything else leaves it to the lead).
 * Only approved registry coaches; the lead accepts in the Project coaches tab.
 */
function handleJoinProject(data) {
  var email = lower_(data.email);
  var project = findProject_(data.project);
  if (!project || lower_(project.Status) !== 'open') return jsonResponse({ success: false, error: 'project_closed' });
  if (!email) return jsonResponse({ success: false, error: 'email_required' });
  var coach = registryCoach_(email);
  if (!coach) return jsonResponse({ success: false, error: 'not_in_registry' });
  var typed = email;
  email = coach.email;
  var places = Number(data.places);
  if (!(places >= 1 && places <= 5 && Math.floor(places) === places)) places = '';

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return jsonResponse({ success: false, error: 'busy' });
  try {
    var table = readTable_('Project coaches');
    var already = table.rows.filter(function (c) {
      return lower_(c.Project) === lower_(project.Slug) && lower_(c['Coach email']) === email;
    })[0];
    if (already) return jsonResponse({ success: true, status: lower_(already.Status) || 'pending' });
    appendObject_(table, {
      'Project': lower_(project.Slug), 'Coach email': email, 'Coach name': coach.name,
      'Status': 'pending', 'Places': places, 'Joined at': new Date(),
    });
  } finally {
    lock.releaseLock();
  }

  var settings = getSettings();
  sendMail_({
    to: leadEmail_(project),
    subject: coach.name + ' wants to join ' + project.Name,
    body: coach.name + ' (' + email + ') asked to take part in ' + project.Name
      + (places ? ' and can take ' + places + (places === 1 ? ' participant' : ' participants') : '') + '.\n\n'
      + 'To accept, open the Projects file, tab "Project coaches", and set Status to "accepted"'
      + (places ? ' (change Places if you want a different number).\n'
        : ' (Places: leave empty for ' + (project['Places per coach'] || 'the default') + ', or type a number).\n'),
  });
  sendMail_({
    to: typed,
    replyTo: leadEmail_(project),
    subject: 'You asked to join ' + project.Name + ' — ' + settings.SENDER_NAME,
    body: 'Hello ' + coach.name + ',\n\n'
      + 'Thank you for joining ' + project.Name + '. ' + (project['Lead name'] || 'The project lead')
      + ' will confirm your place'
      + (places ? ' for up to ' + places + (places === 1 ? ' participant' : ' participants') : ' and let you know how many participants you can take') + '.\n\n'
      + 'If it was not you, just ignore this letter.\n\n' + settings.SENDER_NAME + '\n',
  });
  return jsonResponse({ success: true, status: 'pending' });
}

/**
 * Asks Fienta about a ticket. Returns { ok, error, email }: ok only for a
 * ticket of this event that has not been used.
 */
function checkFientaTicket_(code, eventId) {
  var key = (PropertiesService.getScriptProperties().getProperty('FIENTA_API_KEY') || '').trim();
  if (!key) return { ok: false, error: 'fienta_not_configured' };
  var response = UrlFetchApp.fetch('https://fienta.com/api/v1/tickets/' + encodeURIComponent(code), {
    headers: { Authorization: 'Bearer ' + key, accept: 'application/json' },
    muteHttpExceptions: true,
  });
  var status = response.getResponseCode();
  if (status === 404) return { ok: false, error: 'ticket_not_found' };
  if (status !== 200) {
    Logger.log('Fienta ' + status + ': ' + response.getContentText().slice(0, 300));
    return { ok: false, error: 'fienta_unavailable' };
  }
  var ticket = JSON.parse(response.getContentText()).ticket || {};
  if (String(ticket.event_id) !== String(eventId).trim()) return { ok: false, error: 'ticket_other_event' };
  if (ticket.status !== 'UNUSED') return { ok: false, error: 'ticket_used' };
  return { ok: true, email: lower_(ticket.order_email) };
}

/** Marks a ticket used in Fienta. A failure is logged: the Matches row already stops a second use. */
function markFientaTicketUsed_(code) {
  var key = (PropertiesService.getScriptProperties().getProperty('FIENTA_API_KEY') || '').trim();
  try {
    var response = UrlFetchApp.fetch('https://fienta.com/api/v1/tickets/' + encodeURIComponent(code), {
      method: 'put',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + key, accept: 'application/json' },
      payload: JSON.stringify({
        status: 'USED',
        used_at: Utilities.formatDate(new Date(), 'Etc/UTC', 'yyyy-MM-dd HH:mm:ss'),
      }),
      muteHttpExceptions: true,
    });
    if (response.getResponseCode() !== 200) {
      Logger.log('Fienta mark used ' + response.getResponseCode() + ': ' + response.getContentText().slice(0, 300));
    }
  } catch (err) {
    Logger.log('Fienta mark used: ' + err.message);
  }
}

/**
 * POST { action: 'chooseCoach', project, coachEmail, name, email, ticket, consent }
 * A participant chooses her coach. The same ticket asked twice returns the
 * first match, so a retry after a slow answer cannot make a second one.
 */
function handleChooseCoach(data) {
  var project = findProject_(data.project);
  if (!project || lower_(project.Status) !== 'open') return jsonResponse({ success: false, error: 'project_closed' });
  var name = (data.name || '').toString().trim();
  var email = lower_(data.email);
  var coachEmail = lower_(data.coachEmail);
  var eventId = (project['Fienta event ID'] || '').toString().trim();
  var paid = !!eventId;
  // Tickets sold in a partner's Fienta, out of reach of our key: `manual` in the
  // event ID takes the number as given, and the lead checks it against the order letters.
  var manual = lower_(eventId) === 'manual';
  // A gift project: the code printed on the guest's certificate, from the Codes tab.
  var codes = ticketKind_(project) === 'code';
  var ticket = (data.ticket || '').toString().trim().toUpperCase();
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return jsonResponse({ success: false, error: 'name_email_required' });
  if (data.consent !== true) return jsonResponse({ success: false, error: 'consent_required' });
  if (paid && !ticket) return jsonResponse({ success: false, error: 'ticket_required' });
  if (manual && !/^[A-Z0-9]{6,20}$/.test(ticket)) return jsonResponse({ success: false, error: 'ticket_not_found' });
  if (codes && !codeIssued_(project, ticket)) return jsonResponse({ success: false, error: 'ticket_not_found' });
  // A free project has no ticket: one choice per email.
  var key = paid ? ticket : 'email:' + email;

  var earlierMatch = function (rows) {
    return rows.filter(function (m) {
      return lower_(m.Project) === lower_(project.Slug) && (m.Ticket || '').toString().toUpperCase() === key.toUpperCase();
    })[0];
  };
  // A ticket already used answers at once, without queueing behind other choices.
  var seen = earlierMatch(readTable_('Matches').rows);
  if (seen) return jsonResponse({ success: true, already: true, coachName: seen['Coach name'] });

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return jsonResponse({ success: false, error: 'busy' });
  var coach;
  try {
    var matches = readTable_('Matches');
    var earlier = earlierMatch(matches.rows);
    if (earlier) return jsonResponse({ success: true, already: true, coachName: earlier['Coach name'] });

    coach = projectPlaces_(project, readTable_('Project coaches').rows, matches.rows)
      .filter(function (c) { return c.email === coachEmail; })[0];
    if (!coach) return jsonResponse({ success: false, error: 'coach_not_in_project' });
    if (coach.placesLeft < 1) return jsonResponse({ success: false, error: 'coach_full' });

    if (paid && !manual && !codes) {
      var check = checkFientaTicket_(ticket, eventId);
      if (!check.ok) return jsonResponse({ success: false, error: check.error });
    }
    appendObject_(matches, {
      'Project': lower_(project.Slug), 'Ticket': key, 'Participant name': name, 'Participant email': email,
      'Coach email': coach.email, 'Coach name': coach.name, 'Chosen at': new Date(),
      'Consent': formatDate_(new Date()), 'Status': 'active',
    });
    if (paid && !manual && !codes) markFientaTicketUsed_(ticket);
  } finally {
    lock.releaseLock();
  }

  try { publishProjectPlaces_(); } catch (err) { Logger.log('places: ' + err.message); }
  sendIntroduction_(project, coach, name, email);
  if (manual) {
    sendMail_({
      to: leadEmail_(project),
      subject: 'Check ticket ' + ticket + ' — ' + project.Name,
      body: name + ' (' + email + ') chose ' + coach.name + ' in ' + project.Name + ' with ticket ' + ticket + '.\n\n'
        + 'Please check this number against the order letters from Fienta. If there is no such order, set Status to'
        + ' "cancelled" in the Matches tab, which frees the place, and let the coach know.\n',
    });
  }
  return jsonResponse({ success: true, coachName: coach.name });
}

/** The introduction letter, to the participant and to the coach; replies go to the lead. */
function sendIntroduction_(project, coach, name, email) {
  var settings = getSettings();
  var sessions = Number(project.Sessions) === 1 ? 'your session'
    : project.Sessions ? project.Sessions + ' sessions' : 'your sessions';
  var lead = (project['Lead name'] || 'the project lead') + ' (' + leadEmail_(project) + ')';
  sendMail_({
    to: email,
    replyTo: leadEmail_(project),
    subject: 'Your coach in ' + project.Name + ': ' + coach.name,
    body: 'Hello ' + name + ',\n\n'
      + 'Thank you for choosing your coach in ' + project.Name + '. Your coach is ' + coach.name
      + ', ' + coach.email + '.\n\n'
      + coach.name + ' has your email and will write to you to arrange ' + sessions + '. '
      + 'You can also write first.\n\n'
      + 'Questions about the programme: ' + lead + ' — just reply to this letter.\n\n'
      + settings.SENDER_NAME + '\n',
  });
  sendMail_({
    to: coach.email,
    replyTo: leadEmail_(project),
    subject: 'New participant in ' + project.Name + ': ' + name,
    body: 'Hello ' + coach.name + ',\n\n'
      + name + ' (' + email + ') chose you as their coach in ' + project.Name + '. '
      + (ticketKind_(project) === 'fienta' ? 'The programme is already paid. ' : '')
      + 'Please write to them to arrange ' + sessions + '.\n\n'
      + 'Questions: ' + lead + ' — reply to this letter.\n\n'
      + settings.SENDER_NAME + '\n',
  });
}

/** An edit in the Projects file: refresh the places in the open file. */
function publishProjectPlacesOnEdit() {
  publishProjectPlaces_();
}

// Google and Microsoft by signing in (Rylee, 2026-12-17: "if someone has Google Drive or Google Workspace, they want that to
// immediately work"). The owner presses one button, signs in on Google's or Microsoft's own page, and Ops gets read-only access
// it renews by itself. It uses the sign-in apps Ops already has for mail (connectors/mailbox.ts), and the same way back.
// Every request is written here by hand from the providers' own documents, read 2026-12-17:
//   Drive v3 files.list / files.export / files.get, Sheets v4 spreadsheets.values.get and spreadsheets.get, Calendar v3
//   calendarList.list and events.list; Microsoft Graph v1.0 driveItem search, recent, sharedWithMe, workbook usedRange and
//   worksheets, and calendarView.
// Since 0000282 (Rylee 2026-12-20: "they need to be able to be picked whatever they want"): the owner picks Look only, Look and
// change or Full access, and the sign-in asks Google or Microsoft for the scopes of that level (`scopeAt`). The change parts below
// were written from the same documents, read 2026-12-20: Drive v3 files.create / files.update / files.copy / files.delete /
// permissions.create, Sheets v4 values.update / values.append / spreadsheets.create, Calendar v3 events.insert / patch / delete;
// Graph v1.0 driveItem create folder / update / copy / delete / invite, workbook range update and table rows add, event create /
// update / delete. Which of them Ask may use is decided by the level (outside.ts ceiling): deleting and sharing only at Full access.
// Every change waits for a person to press Confirm.
import type { RawPart } from './api-link';
import { DRIVE_TOOLS, GOOGLE_TOOLS } from './google-tools.ts';

export type SignIn = 'google' | 'microsoft';
export interface SignInRecipe { name: string; host: string; base: string; /** Look only. */ scope: string; /** Look and change, and Full access. */ change: string; full: string; parts: RawPart[]; covers: string;
  /** Signed in with the client Google marks as an AI agent: the same things, through Google's own servers for AI (docs/PLAN-google-drive-mcp-2026-12-22.md). */
  agent?: { scope: string; change: string; full: string; parts: RawPart[] } }

export const SIGNIN: Record<SignIn, SignInRecipe> = {
  google: {
    name: 'Google Drive and Calendar', host: 'www.googleapis.com', base: 'https://www.googleapis.com', covers: 'Drive, Docs, Sheets and Calendar',
    scope: 'openid email https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/calendar.readonly',
    change: 'openid email https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly',
    full: 'openid email https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/calendar',
    parts: [
      { name: 'find_files', title: 'Find files in Google Drive', method: 'GET', path: '/drive/v3/files', about: 'Lists files the person can see in Drive, newest first. q uses Drive search words, for example: name contains \'price\' and trashed = false; mimeType = \'application/vnd.google-apps.spreadsheet\'; fullText contains \'invoice\'; \'FOLDER_ID\' in parents. Sheets have mimeType application/vnd.google-apps.spreadsheet, Docs application/vnd.google-apps.document.',
        takes: [{ name: 'q', about: 'Drive search words. Add trashed = false.' }, { name: 'pageSize', type: 'integer', about: 'At most 100.' }, { name: 'orderBy', about: 'For example modifiedTime desc.' }, { name: 'fields', about: 'Use nextPageToken,files(id,name,mimeType,modifiedTime,owners(displayName),webViewLink)' }, { name: 'pageToken' }, { name: 'corpora', about: 'allDrives to include shared drives.' }, { name: 'includeItemsFromAllDrives', type: 'boolean' }, { name: 'supportsAllDrives', type: 'boolean' }] },
      { name: 'read_doc', title: 'Read a Google Doc or Slides as text', method: 'GET', path: '/drive/v3/files/{fileId}/export', about: 'The text of a Google Doc (mimeType text/plain) or Slides (text/plain). For a Sheet use read_sheet instead. Google gives at most 10 MB.',
        takes: [{ name: 'fileId', needed: true }, { name: 'mimeType', needed: true, about: 'text/plain' }] },
      { name: 'read_file', title: 'Read a plain file from Drive', method: 'GET', path: '/drive/v3/files/{fileId}', about: 'With alt=media: the content of a file that was uploaded as text, CSV or JSON. Without it: the file\'s details. Not for PDFs, pictures or Google Docs.',
        takes: [{ name: 'fileId', needed: true }, { name: 'alt', about: 'media for the content.' }, { name: 'fields' }, { name: 'supportsAllDrives', type: 'boolean' }] },
      { name: 'sheet_tabs', title: 'List the tabs of a Google Sheet', method: 'GET', path: '/v4/spreadsheets/{spreadsheetId}', host: 'sheets.googleapis.com', about: 'The sheet\'s title and each tab\'s name and size. Use fields=properties.title,sheets.properties(title,gridProperties)',
        takes: [{ name: 'spreadsheetId', needed: true }, { name: 'fields' }] },
      { name: 'read_sheet', title: 'Read cells from a Google Sheet', method: 'GET', path: '/v4/spreadsheets/{spreadsheetId}/values/{range}', host: 'sheets.googleapis.com', about: 'The values in a range, row by row. range is a tab name, or a tab name and cells, like Sheet1 or Prices!A1:F200.',
        takes: [{ name: 'spreadsheetId', needed: true }, { name: 'range', needed: true }, { name: 'valueRenderOption', about: 'FORMATTED_VALUE (default) or UNFORMATTED_VALUE.' }, { name: 'dateTimeRenderOption', about: 'FORMATTED_STRING for readable dates.' }] },
      { name: 'list_calendars', title: 'List Google calendars', method: 'GET', path: '/calendar/v3/users/me/calendarList', about: 'Every calendar the person has: id, name, time zone. Their own is id primary.', takes: [{ name: 'maxResults', type: 'integer' }] },
      { name: 'calendar_events', title: 'Events in a Google calendar', method: 'GET', path: '/calendar/v3/calendars/{calendarId}/events', about: 'Events between two times, as RFC 3339 like 2026-12-18T00:00:00-07:00. Use calendarId primary for their own calendar, singleEvents=true and orderBy=startTime.',
        takes: [{ name: 'calendarId', needed: true }, { name: 'timeMin' }, { name: 'timeMax' }, { name: 'q', about: 'Words to search for.' }, { name: 'singleEvents', type: 'boolean' }, { name: 'orderBy', about: 'startTime' }, { name: 'maxResults', type: 'integer', about: 'At most 250.' }, { name: 'pageToken' }, { name: 'timeZone' }] },
      // ---- changes (Look and change, Full access)
      { name: 'create_file', title: 'Make a folder, Doc or Sheet in Google Drive', method: 'POST', path: '/drive/v3/files', change: true, about: 'Makes an empty folder (mimeType application/vnd.google-apps.folder), Google Doc (application/vnd.google-apps.document) or Sheet (application/vnd.google-apps.spreadsheet). parents is a list with the folder id it goes in.',
        takes: [{ name: 'name', in: 'body', needed: true }, { name: 'mimeType', in: 'body', needed: true }, { name: 'parents', in: 'body', type: 'array' }, { name: 'description', in: 'body' }, { name: 'supportsAllDrives', type: 'boolean' }] },
      { name: 'update_file', title: 'Rename or move a file in Google Drive', method: 'PATCH', path: '/drive/v3/files/{fileId}', about: 'Renames a file (name) or moves it: addParents is the new folder id, removeParents the old one.',
        takes: [{ name: 'fileId', needed: true }, { name: 'name', in: 'body' }, { name: 'description', in: 'body' }, { name: 'addParents' }, { name: 'removeParents' }, { name: 'supportsAllDrives', type: 'boolean' }] },
      { name: 'copy_file', title: 'Copy a file in Google Drive', method: 'POST', path: '/drive/v3/files/{fileId}/copy', change: true, about: 'Makes a copy, with a new name and folder if given.',
        takes: [{ name: 'fileId', needed: true }, { name: 'name', in: 'body' }, { name: 'parents', in: 'body', type: 'array' }, { name: 'supportsAllDrives', type: 'boolean' }] },
      { name: 'write_sheet', title: 'Write cells in a Google Sheet', method: 'PUT', path: '/v4/spreadsheets/{spreadsheetId}/values/{range}', host: 'sheets.googleapis.com', about: 'Writes values into a range, row by row: values is a list of rows, each a list of cells. valueInputOption USER_ENTERED reads them as typed.',
        takes: [{ name: 'spreadsheetId', needed: true }, { name: 'range', needed: true }, { name: 'values', in: 'body', type: 'array', needed: true }, { name: 'valueInputOption', needed: true, about: 'USER_ENTERED' }] },
      { name: 'add_rows', title: 'Add rows to a Google Sheet', method: 'POST', path: '/v4/spreadsheets/{spreadsheetId}/values/{range}:append', host: 'sheets.googleapis.com', change: true, about: 'Adds rows under the last filled row of a tab. range is the tab name. values is a list of rows.',
        takes: [{ name: 'spreadsheetId', needed: true }, { name: 'range', needed: true }, { name: 'values', in: 'body', type: 'array', needed: true }, { name: 'valueInputOption', needed: true, about: 'USER_ENTERED' }, { name: 'insertDataOption', about: 'INSERT_ROWS' }] },
      { name: 'create_sheet', title: 'Make a new Google Sheet', method: 'POST', path: '/v4/spreadsheets', host: 'sheets.googleapis.com', change: true, about: 'Makes a spreadsheet. properties is { "title": "..." }; sheets is a list like [{ "properties": { "title": "Tab 1" } }].',
        takes: [{ name: 'properties', in: 'body', type: 'object', needed: true }, { name: 'sheets', in: 'body', type: 'array' }] },
      { name: 'create_event', title: 'Add an event to a Google calendar', method: 'POST', path: '/calendar/v3/calendars/{calendarId}/events', change: true, about: 'start and end are { "dateTime": "2026-12-21T09:00:00-07:00" } or { "date": "2026-12-21" } for all day. attendees is a list of { "email": "..." }. sendUpdates all emails the guests; none does not.',
        takes: [{ name: 'calendarId', needed: true }, { name: 'summary', in: 'body', needed: true }, { name: 'start', in: 'body', type: 'object', needed: true }, { name: 'end', in: 'body', type: 'object', needed: true }, { name: 'description', in: 'body' }, { name: 'location', in: 'body' }, { name: 'attendees', in: 'body', type: 'array' }, { name: 'sendUpdates', about: 'all or none' }] },
      { name: 'update_event', title: 'Change an event in a Google calendar', method: 'PATCH', path: '/calendar/v3/calendars/{calendarId}/events/{eventId}', about: 'Changes only the fields sent.',
        takes: [{ name: 'calendarId', needed: true }, { name: 'eventId', needed: true }, { name: 'summary', in: 'body' }, { name: 'start', in: 'body', type: 'object' }, { name: 'end', in: 'body', type: 'object' }, { name: 'description', in: 'body' }, { name: 'location', in: 'body' }, { name: 'attendees', in: 'body', type: 'array' }, { name: 'sendUpdates' }] },
      // ---- Full access only (they delete or share)
      { name: 'delete_event', title: 'Delete an event from a Google calendar', method: 'DELETE', path: '/calendar/v3/calendars/{calendarId}/events/{eventId}', about: 'Removes the event.', takes: [{ name: 'calendarId', needed: true }, { name: 'eventId', needed: true }, { name: 'sendUpdates' }] },
      { name: 'delete_file', title: 'Delete a file from Google Drive', method: 'DELETE', path: '/drive/v3/files/{fileId}', about: 'Deletes the file for good. It skips the trash and cannot be brought back, so say so on the card.', takes: [{ name: 'fileId', needed: true }, { name: 'supportsAllDrives', type: 'boolean' }] },
      { name: 'share_file', title: 'Share a Google Drive file', method: 'POST', path: '/drive/v3/files/{fileId}/permissions', kill: true, about: 'Gives someone access: role reader, commenter or writer; type user with emailAddress. sendNotificationEmail true emails them.',
        takes: [{ name: 'fileId', needed: true }, { name: 'role', in: 'body', needed: true }, { name: 'type', in: 'body', needed: true }, { name: 'emailAddress', in: 'body' }, { name: 'sendNotificationEmail', type: 'boolean' }, { name: 'supportsAllDrives', type: 'boolean' }] },
    ],
    agent: {
      scope: 'openid email https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.readonly',
      change: 'openid email https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events',
      full: 'openid email https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events',
      parts: [...DRIVE_TOOLS, ...GOOGLE_TOOLS],
    },
  },
  microsoft: {
    name: 'Microsoft OneDrive and Outlook calendar', host: 'graph.microsoft.com', base: 'https://graph.microsoft.com/v1.0', covers: 'OneDrive, SharePoint files shared with you, Excel and the Outlook calendar',
    scope: 'offline_access openid email User.Read Files.Read.All Calendars.Read',
    change: 'offline_access openid email User.Read Files.ReadWrite.All Calendars.ReadWrite', full: 'offline_access openid email User.Read Files.ReadWrite.All Calendars.ReadWrite',
    parts: [
      { name: 'recent_files', title: 'Recent files in OneDrive', method: 'GET', path: '/me/drive/recent', about: 'Files the person opened or changed lately, with id, name, the drive (parentReference.driveId) and web address.', takes: [{ name: '$top', type: 'integer' }] },
      { name: 'find_files', title: 'Find files in OneDrive', method: 'GET', path: '/me/drive/root/search(q=\'{q}\')', about: 'Searches file names and contents in their OneDrive. Each result has id and parentReference.driveId.', takes: [{ name: 'q', needed: true, about: 'Words to look for.' }, { name: '$top', type: 'integer' }, { name: '$select', about: 'id,name,file,lastModifiedDateTime,webUrl,parentReference' }] },
      { name: 'shared_files', title: 'Files shared with them', method: 'GET', path: '/me/drive/sharedWithMe', about: 'Files others shared, including from SharePoint and Teams. Use remoteItem.id and remoteItem.parentReference.driveId with the drive_ parts.', takes: [{ name: '$top', type: 'integer' }] },
      { name: 'excel_tabs', title: 'List the tabs of an Excel file', method: 'GET', path: '/drives/{driveId}/items/{itemId}/workbook/worksheets', about: 'The tabs of an .xlsx file in OneDrive or SharePoint.', takes: [{ name: 'driveId', needed: true }, { name: 'itemId', needed: true }] },
      { name: 'read_excel', title: 'Read the cells of an Excel tab', method: 'GET', path: '/drives/{driveId}/items/{itemId}/workbook/worksheets/{sheet}/usedRange', about: 'Every filled cell of one tab. Use $select=address,values.', takes: [{ name: 'driveId', needed: true }, { name: 'itemId', needed: true }, { name: 'sheet', needed: true, about: 'The tab\'s name.' }, { name: '$select' }] },
      { name: 'calendar_events', title: 'Events in the Outlook calendar', method: 'GET', path: '/me/calendarView', about: 'Events between two times, like 2026-12-18T00:00:00-07:00. Use $select=subject,start,end,location,organizer,attendees and $orderby=start/dateTime.', takes: [{ name: 'startDateTime', needed: true }, { name: 'endDateTime', needed: true }, { name: '$select' }, { name: '$orderby' }, { name: '$top', type: 'integer', about: 'At most 100.' }] },
      // ---- changes (Look and change, Full access)
      { name: 'create_folder', title: 'Make a folder in OneDrive', method: 'POST', path: '/me/drive/root/children', change: true, about: 'Makes a folder at the top of their OneDrive. folder is {}.', takes: [{ name: 'name', in: 'body', needed: true }, { name: 'folder', in: 'body', type: 'object', needed: true, about: 'Always {}.' }] },
      { name: 'create_subfolder', title: 'Make a folder inside a folder', method: 'POST', path: '/drives/{driveId}/items/{itemId}/children', change: true, about: 'Makes a folder inside the folder itemId. folder is {}.', takes: [{ name: 'driveId', needed: true }, { name: 'itemId', needed: true }, { name: 'name', in: 'body', needed: true }, { name: 'folder', in: 'body', type: 'object', needed: true }] },
      { name: 'update_file', title: 'Rename or move a file in OneDrive', method: 'PATCH', path: '/drives/{driveId}/items/{itemId}', about: 'Renames (name) or moves it: parentReference is { "id": "<new folder id>" }.', takes: [{ name: 'driveId', needed: true }, { name: 'itemId', needed: true }, { name: 'name', in: 'body' }, { name: 'parentReference', in: 'body', type: 'object' }] },
      { name: 'copy_file', title: 'Copy a file in OneDrive', method: 'POST', path: '/drives/{driveId}/items/{itemId}/copy', change: true, about: 'Copies it. Microsoft finishes the copy a moment later.', takes: [{ name: 'driveId', needed: true }, { name: 'itemId', needed: true }, { name: 'name', in: 'body' }, { name: 'parentReference', in: 'body', type: 'object' }] },
      { name: 'write_excel', title: 'Write cells in an Excel tab', method: 'PATCH', path: "/drives/{driveId}/items/{itemId}/workbook/worksheets/{sheet}/range(address='{address}')", about: 'Writes values into a range like A1:C3: values is a list of rows, each a list of cells, the same size as the range.',
        takes: [{ name: 'driveId', needed: true }, { name: 'itemId', needed: true }, { name: 'sheet', needed: true }, { name: 'address', needed: true }, { name: 'values', in: 'body', type: 'array', needed: true }] },
      { name: 'add_table_rows', title: 'Add rows to an Excel table', method: 'POST', path: '/drives/{driveId}/items/{itemId}/workbook/tables/{table}/rows', change: true, about: 'Adds rows to the end of a table: values is a list of rows.', takes: [{ name: 'driveId', needed: true }, { name: 'itemId', needed: true }, { name: 'table', needed: true }, { name: 'values', in: 'body', type: 'array', needed: true }] },
      { name: 'create_event', title: 'Add an event to the Outlook calendar', method: 'POST', path: '/me/events', change: true, about: 'start and end are { "dateTime": "2026-12-21T09:00:00", "timeZone": "America/Edmonton" }. Outlook sends invitations to every attendee as soon as it is made. attendees is a list of { "emailAddress": { "address": "..." }, "type": "required" }.',
        takes: [{ name: 'subject', in: 'body', needed: true }, { name: 'start', in: 'body', type: 'object', needed: true }, { name: 'end', in: 'body', type: 'object', needed: true }, { name: 'body', in: 'body', type: 'object', about: '{ "contentType": "text", "content": "..." }' }, { name: 'location', in: 'body', type: 'object', about: '{ "displayName": "..." }' }, { name: 'attendees', in: 'body', type: 'array' }] },
      { name: 'update_event', title: 'Change an Outlook event', method: 'PATCH', path: '/me/events/{id}', about: 'Changes only the fields sent.', takes: [{ name: 'id', needed: true }, { name: 'subject', in: 'body' }, { name: 'start', in: 'body', type: 'object' }, { name: 'end', in: 'body', type: 'object' }, { name: 'body', in: 'body', type: 'object' }, { name: 'location', in: 'body', type: 'object' }, { name: 'attendees', in: 'body', type: 'array' }] },
      // ---- Full access only (they delete or share)
      { name: 'delete_event', title: 'Delete an Outlook event', method: 'DELETE', path: '/me/events/{id}', about: 'Removes the event.', takes: [{ name: 'id', needed: true }] },
      { name: 'delete_file', title: 'Delete a file from OneDrive', method: 'DELETE', path: '/drives/{driveId}/items/{itemId}', about: 'Moves it to the OneDrive recycle bin.', takes: [{ name: 'driveId', needed: true }, { name: 'itemId', needed: true }] },
      { name: 'share_file', title: 'Share a OneDrive file', method: 'POST', path: '/drives/{driveId}/items/{itemId}/invite', kill: true, about: 'Gives people access: recipients is a list of { "email": "..." }, roles ["read"] or ["write"], requireSignIn true, sendInvitation true emails them.',
        takes: [{ name: 'driveId', needed: true }, { name: 'itemId', needed: true }, { name: 'recipients', in: 'body', type: 'array', needed: true }, { name: 'roles', in: 'body', type: 'array', needed: true }, { name: 'requireSignIn', in: 'body', type: 'boolean' }, { name: 'sendInvitation', in: 'body', type: 'boolean' }, { name: 'message', in: 'body' }] },
    ],
  },
};

/** The scopes a sign-in asks for at a level. */
/** How a link is set up: the plain APIs, or Google's servers for AI when it was signed in to with the agent client. */
export const recipe = (p: SignIn, agent = false) => agent && SIGNIN[p].agent || SIGNIN[p];
export const scopeAt = (p: SignIn, level: string, agent = false) => { const R = recipe(p, agent); return level === 'full' ? R.full : level === 'change' ? R.change : R.scope; };
/** Scopes a level needs that were not granted. Microsoft's sign-in answer lists them by short name. */
export function missingScopes(p: SignIn, level: string, granted: string, agent = false) {
  const g = new Set(granted.split(/\s+/).map(x => x.toLowerCase()).flatMap(x => [x, x.split('/').pop()!]));
  return scopeAt(p, level, agent).split(' ').filter(x => !['openid', 'email', 'offline_access'].includes(x)).filter(x => !g.has(x.toLowerCase()) && !g.has(x.split('/').pop()!.toLowerCase()));
}

/** Which sign-in a service name means, if any. */
export function signinFor(text: string): SignIn | undefined {
  const t = text.toLowerCase();
  if (/\b(google (drive|workspace|docs?|sheets?|calendar|slides|apps)|g ?suite|gdrive)\b/.test(t)) return 'google';
  if (/\b(onedrive|one drive|sharepoint|share point|outlook calendar|microsoft 365|office 365|m365|o365|excel online|microsoft (excel|calendar|onedrive|teams files))\b/.test(t)) return 'microsoft';
  return undefined;
}

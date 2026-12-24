// Google Calendar and Sheets through Google's own MCP servers. From February 1, 2027 Google wants AI agents there instead of on the
// plain APIs (Google Workspace documents, read 2026-12-22). Only the road changes: the link is still a card checked by hand, with the
// same levels, Confirm and renewals. Every part names one tool on Google's server (`tool`), and takes what that tool takes, as the
// servers listed them on 2026-12-22 (tests/google-tools.json).
//  - Google emails every guest unless told not to. Here nobody is emailed unless `email_guests` is true, and the card always says so.
//  - Google's Sheets server can't make a new spreadsheet, so there is no part for it.
import type { RawPart } from './api-link';

const CAL = { host: 'calendarmcp.googleapis.com', path: '/mcp/v1' }, SHEET = { host: 'sheetsmcp.googleapis.com', path: '/mcp/v1' };
const ID = { name: 'spreadsheetId', needed: true, about: 'The long part of the sheet’s link between /d/ and /edit. Ask for the link if they only gave a name.' };
const WHICH = { name: 'calendarId', about: 'Left out: their own calendar. Others come from list_calendars.' }, EVENT = { name: 'eventId', needed: true, about: 'From calendar_events.' };
const TOLD = { name: 'email_guests', type: 'boolean', about: 'Whether Google emails the guests about it. Only true when they asked for that. Left out: nobody is emailed.' };
const ZONE = { name: 'timeZone', about: 'Like America/Edmonton. Only when they name one.' }, TIMES = 'Times are written without a time zone, like 2026-12-21T09:00:00.';
const WHOLE = { name: 'allDay', type: 'boolean', about: 'Whole days: startTime is the first day, endTime the day after the last.' };

export const GOOGLE_TOOLS: RawPart[] = [
  { name: 'list_calendars', tool: 'list_calendars', method: 'GET', ...CAL, title: 'List Google calendars', about: 'Every calendar the person has: id and name.', takes: [{ name: 'pageSize', type: 'integer', about: 'At most 250.' }, { name: 'pageToken' }] },
  { name: 'calendar_events', tool: 'list_events', method: 'GET', ...CAL, title: 'Events in a Google calendar', about: `Events between two times. With no times it gives the next 7 days, so always give both for anything else. ${TIMES}`, takes: [WHICH, { name: 'startTime' }, { name: 'endTime' }, { name: 'fullText', about: 'Words to search for.' }, { name: 'orderBy', about: 'startTime' }, ZONE, { name: 'pageSize', type: 'integer', about: 'At most 250.' }, { name: 'pageToken' }] },
  { name: 'sheet_tabs', tool: 'get_spreadsheet', method: 'GET', ...SHEET, title: 'List the tabs of a Google Sheet', about: 'The sheet’s title and each tab’s name and size.', takes: [ID] },
  { name: 'read_sheet', tool: 'get_values', method: 'GET', ...SHEET, title: 'Read cells from a Google Sheet', about: 'The values in a range, row by row. range is a tab name, or a tab name and cells, like Sheet1 or Prices!A1:F200.', takes: [ID, { name: 'range', needed: true }] },
  // ---- changes (Look and change, Full access)
  { name: 'write_sheet', tool: 'update_values', method: 'POST', change: true, ...SHEET, title: 'Write cells in a Google Sheet', about: 'Writes words and numbers into a range, row by row: values is a list of rows, each a list of cells. For formulas use write_formulas.', takes: [ID, { name: 'range', needed: true }, { name: 'values', type: 'array', needed: true }] },
  { name: 'write_formulas', tool: 'update_formulas', method: 'POST', change: true, ...SHEET, title: 'Write formulas in a Google Sheet', about: 'Writes formulas into a range: a list of rows, each a list of formulas that start with =.', takes: [ID, { name: 'range', needed: true }, { name: 'formulas', type: 'array', needed: true }] },
  { name: 'add_rows', tool: 'append_values', method: 'POST', change: true, ...SHEET, title: 'Add rows to a Google Sheet', about: 'Adds rows under the last filled row of a tab. range is the tab name. values is a list of rows.', takes: [ID, { name: 'range', needed: true }, { name: 'values', type: 'array', needed: true }] },
  { name: 'create_event', tool: 'create_event', method: 'POST', change: true, ...CAL, title: 'Add an event to a Google calendar', about: `${TIMES} attendees is a list of { "email": "..." }: it goes on their calendars too.`, takes: [WHICH, { name: 'summary', needed: true, about: 'Its title.' }, { name: 'startTime', needed: true }, { name: 'endTime', needed: true }, ZONE, WHOLE, { name: 'description' }, { name: 'location' }, { name: 'attendees', type: 'array' }, TOLD] },
  { name: 'update_event', tool: 'update_event', method: 'POST', change: true, ...CAL, title: 'Change an event in a Google calendar', about: `Changes only what is given. ${TIMES} addedAttendees is a list of { "email": "..." }; removedAttendeeEmails a list of addresses.`, takes: [WHICH, EVENT, { name: 'summary', about: 'Its new title.' }, { name: 'startTime' }, { name: 'endTime' }, ZONE, WHOLE, { name: 'description' }, { name: 'location' }, { name: 'addedAttendees', type: 'array' }, { name: 'removedAttendeeEmails', type: 'array' }, TOLD] },
  // ---- Full access only (it deletes)
  { name: 'delete_event', tool: 'delete_event', method: 'POST', kill: true, ...CAL, title: 'Delete an event from a Google calendar', about: 'Removes the event.', takes: [WHICH, EVENT, TOLD] },
];

// ---- Drive, for the link an owner signs in to (signin-links.ts). Google's Drive server, listed 2026-12-22. The names are the ones the
// plain-API parts had, so what an owner picked part by part carries over.
const DRIVE = { host: 'drivemcp.googleapis.com', path: '/mcp/v1' }, FILE = { name: 'fileId', needed: true, about: 'From find_files, or the long part of the file’s link.' };
const FOLDER = 'The id of the folder it goes in, from find_files.', READS = 'Google Docs, Slides and Sheets, PDFs, Word, Excel and PowerPoint files, text files and pictures. A very long file can come back cut short: say so.';
export const DRIVE_TOOLS: RawPart[] = [
  { name: 'find_files', tool: 'search_files', method: 'GET', ...DRIVE, title: 'Find files in Google Drive', about: 'Files the person can see in Drive, with a few words from each. query uses Google’s words, for example: title contains \'price\'; fullText contains \'invoice\'; mimeType = \'application/vnd.google-apps.spreadsheet\' (Docs end in .document, folders in .folder); \'FOLDER_ID\' in ancestors; modifiedTime > \'2026-12-01T00:00:00Z\'. Join them with and, or, not. It is title, never name.',
    takes: [{ name: 'query', needed: true }, { name: 'orderBy', about: 'modifiedTime desc for the newest first. Left out: the best match first.' }, { name: 'pageSize', type: 'integer', about: 'At most 50.' }, { name: 'pageToken' }] },
  { name: 'read_doc', tool: 'read_file_content', method: 'GET', ...DRIVE, title: 'Read a Google Doc or Slides as text', about: `The words in a file. It reads ${READS} For cells in a Sheet use read_sheet.`, takes: [FILE, { name: 'includeComments', type: 'boolean' }] },
  { name: 'read_file', tool: 'read_file_content', method: 'GET', ...DRIVE, title: 'Read a file from Google Drive', about: `The words in a file. It reads ${READS}`, takes: [FILE] },
  { name: 'create_file', tool: 'create_file', method: 'POST', change: true, ...DRIVE, title: 'Make a folder, Doc or Sheet in Google Drive', about: 'Makes an empty folder (contentMimeType application/vnd.google-apps.folder), Google Doc (application/vnd.google-apps.document) or Sheet (application/vnd.google-apps.spreadsheet). With textContent and contentMimeType text/plain it makes a Doc with those words in it.',
    takes: [{ name: 'title', needed: true }, { name: 'contentMimeType', needed: true }, { name: 'textContent' }, { name: 'parentId', about: FOLDER }] },
  { name: 'update_file', tool: 'update_file', method: 'POST', change: true, ...DRIVE, title: 'Rename or move a file in Google Drive', about: 'title is its new name; parentId is the folder it moves to. Give only what changes.', takes: [FILE, { name: 'title' }, { name: 'description' }, { name: 'parentId', about: FOLDER }] },
  { name: 'copy_file', tool: 'copy_file', method: 'POST', change: true, ...DRIVE, title: 'Copy a file in Google Drive', about: 'Makes a copy, with a new name and folder if given.', takes: [FILE, { name: 'title' }, { name: 'parentId', about: FOLDER }] },
  // ---- Full access only (they remove or share)
  { name: 'delete_file', tool: 'trash_file', method: 'POST', kill: true, ...DRIVE, title: 'Move a Google Drive file to the trash', about: 'It goes to the trash in Drive, where it can be brought back until Google empties it.', takes: [FILE] },
  { name: 'share_file', tool: 'share_file', method: 'POST', kill: true, ...DRIVE, title: 'Share a Google Drive file (Google may email them)', about: 'Gives one person or group access: role reader, commenter or writer.', takes: [FILE, { name: 'emailAddress', needed: true }, { name: 'role', needed: true, about: 'reader, commenter or writer' }] },
];

/** What the person sees on the card and what is kept: whether guests are emailed is always said, never left to Google. */
export const sayGuests = (put: Record<string, unknown>, args: Record<string, unknown>) => Object.hasOwn(put, 'email_guests') ? { ...args, email_guests: args.email_guests === true } : args;

/** What Google's tool is given. */
export function toolArgs(tool: string, put: Record<string, unknown>, args: Record<string, unknown>): Record<string, unknown> {
  const { email_guests, ...a } = args;
  if (Object.hasOwn(put, 'email_guests')) a.notificationLevel = email_guests === true ? 'ALL' : 'NONE';
  if (tool === 'get_spreadsheet') a.fields = ['properties.title', 'sheets.properties.title', 'sheets.properties.gridProperties'];   // never the cells
  return Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined && v !== null && v !== ''));
}

# Bring in your lists


Your equipment, locations, people, customers and prices: nobody should have to type them in twice. Three ways to bring over what you keep today:
- **Set up with OSMO**: upload your lists, rate sheets or old invoices, and it drafts the records for you to check once. See [Set up with OSMO](03-set-up-with-the-assistant.md).
- **Import a list** yourself, as below.
- **Connect the tool it lives in**, so OSMO and your own tools read it where it is. See [Connect the tools you already use](08-connect-your-tools.md).

Only add what your company has. A business with no vehicles or equipment can skip those parts.

## Import a list
1. **Connections** → **Import a list** (or **Fleet** → **Import fleet**, **People** → **Import staff**).
2. Pick what it is: **Customer list**, **Fleet list** (vehicles and equipment) or **Staff list** (your people).
3. Pick how you're bringing it: **Excel or CSV**, a **Google Sheets link** or **Paste cells**. The row with the column names is found for you, and the file is read and not kept.
4. **Check the columns**: each column is matched to a field, and you can change or ignore any of them.
5. Check the **Preview**, then import. New types and locations are listed before anything is saved.

What gets read:
- **Customers:** a company or person's name; also contact, phone, email, billing email, service address and notes. A customer already in OSMOSIS keeps what it has; only blanks, new contacts and new sites are filled in.
- **Vehicles and equipment:** a unit number and a type (like "Service van" or "Test weight trailer"); also make, model, year, VIN, plate, location, status, registration and inspection dates, odometer, hours, next service, capacity and notes. A unit marked "shop" or "down" comes in as in the shop.
- **People:** a name; also position, location, phone, email, licence, and any column named after a certification (First Aid, WHMIS and so on), read as its expiry date.

Dates can be 2027-03-31, 03/31/2027 or Excel date numbers.

One at a time instead: **Fleet** → **+ Unit**, **People** → **+ Person**, or add a customer on **Customers**.

## Your locations
Shops, offices and warehouses are where people and vehicles start from. Drive times and suggestions measure from them, so each one needs an address.
1. **Settings** → **Company**, in the card named after your **Shops**, **Offices** or **Yards** (or **Places you work from**).
2. Type a name (like "North shop") and an address or town.
3. Click **Add location** (or **Add place**). If the place isn't found on the map, it's still added: use **Change** and try the town name.

A location named in a fleet import is created for you too. Check it has a place on the map.

## Types of vehicles and equipment
**Settings** → **Company** → **Unit types and who can run them**. For each type, set how many people it takes and the licence and certifications needed (**Required certificates**, comma separated). The board only offers people who hold every one, valid on the day of the job. Types you don't use: tap one, then **Remove type**. **Add type** makes your own.

## Your price book
**Invoices** → **Price book**. It starts empty: add what you charge, item by item (a calibration, an hour of repair, a day's rental). Quotes, work orders and invoices fill in their lines from here, and the office check compares work order rates against it. Customer-specific rates go here too.

## If something goes wrong
- **Dates read wrong:** use 2027-03-31 or 03/31/2027.
- **A type wasn't recognised:** it's created as a new type; set it up in Settings.
- **Added by mistake:** an owner can **Remove** a unit or person on its page. It's refused if the record already has history: retire the unit, or set the person to "No longer with us", instead.

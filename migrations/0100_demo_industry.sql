-- The old sample company (id 'demo') never said what kind of work it does, and the code used to guess "oilfield" for any presentation company.
-- That guess is gone: energy words, lookups and screens now come only with the setting. This writes the setting for the one company that needs it.
-- Safe to run again, and older images read it the same way. Run it on the main and the demo database, before the new image.
UPDATE companies SET settings = replace(settings, '"presentation"', '"industry":"oilfield","presentation"')
  WHERE id = 'demo' AND settings LIKE '%"presentation"%' AND settings NOT LIKE '%"industry"%';

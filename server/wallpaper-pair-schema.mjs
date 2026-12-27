export const wallpaperPairName='phone_wallpaper_pairs';
export const wallpaperPairTable={
  columns:[['phone_id','integer'],['selection','text']],
  ddl:`CREATE TABLE phone_wallpaper_pairs (
    phone_id BIGINT PRIMARY KEY,
    selection TEXT NOT NULL CHECK(octet_length(selection)<=1024 AND jsonb_typeof(selection::jsonb) IN ('object','null')),
    migration_rowid BIGINT UNIQUE
  )`
};
export const wallpaperPairFK='ALTER TABLE phone_wallpaper_pairs ADD CONSTRAINT phone_wallpaper_pair_phone_fk FOREIGN KEY(phone_id) REFERENCES phones(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED';

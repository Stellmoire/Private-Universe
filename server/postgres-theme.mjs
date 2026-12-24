// Verify the exact validated PostgreSQL 18 check, not just its name.
const normalize=s=>s.replace(/[\s()]/g,'');
const definition=themes=>normalize("CHECK ((theme = ANY (ARRAY["+themes.map(t=>"'"+t+"'::text").join(', ')+"])))");
const old=['graphite','champagne','velvet','gunmetal'];
export async function themeConstraintState(client,schema){
  const {rows}=await client.query(`SELECT pg_get_constraintdef(c.oid) AS definition,c.convalidated AS validated
    FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
    JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname=$1 AND t.relname='phone_theme_versions'
      AND c.conname='phone_theme_versions_theme_check' AND c.contype='c'`,[schema]);
  if(rows.length!==1||!rows[0].validated)throw Error('Missing validated theme constraint');
  const actual=normalize(rows[0].definition);
  if(actual===definition(old))return 'old';
  if(actual===definition([...old,'walnut']))return 'current';
  throw Error('Unexpected theme constraint');
}

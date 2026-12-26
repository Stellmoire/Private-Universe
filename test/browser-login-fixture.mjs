import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {generateKeyPair,SignJWT} from 'jose';
import {createBrowserLogin} from '../server/browser-login.mjs';
import {BOT} from './fixtures.mjs';

export const OIDC_NOW=1800000000;
const ISSUER='https://oauth.telegram.org',ORIGIN='https://fixture.invalid';
const CLIENT_SECRET='synthetic-browser-client-secret';
export async function makeOidcFixture({maxFlows,clock=()=>OIDC_NOW}={}){
  const {publicKey,privateKey}=await generateKeyPair('RS256');
  const wrong=(await generateKeyPair('RS256')).privateKey;
  const entries=new Map();let sequence=0,exchanges=0;
  const login=createBrowserLogin({clientId:BOT,clientSecret:CLIENT_SECRET,origin:ORIGIN,
    now:clock,maxFlows,verificationKey:publicKey,fetchToken:async(url,request)=>{
      exchanges++;
      assert.equal(url,ISSUER+'/token');assert.equal(request.method,'POST');
      assert.equal(request.redirect,'error');assert.ok(request.signal);
      assert.equal(request.headers.Authorization,'Basic '+Buffer.from(BOT+':'+CLIENT_SECRET).toString('base64'));
      const body=new URLSearchParams(request.body),entry=entries.get(body.get('code'));
      if(!entry)return new Response('{}',{status:400});
      entries.delete(body.get('code'));
      assert.equal(body.get('client_id'),BOT);assert.equal(body.get('grant_type'),'authorization_code');
      assert.equal(body.get('redirect_uri'),ORIGIN+'/api/browser-login/callback');
      assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),entry.challenge);
      if(entry.options.failure)return new Response('{}',{status:503});
      if(entry.options.oversize)return new Response('x'.repeat(65537));
      const claims={iss:ISSUER,aud:BOT,sub:'opaque-synthetic-subject',iat:clock(),exp:clock()+3600,
        nonce:entry.nonce,id:entry.id,...entry.options.claims};
      if(entry.options.dropId)delete claims.id;
      if(entry.options.dropNonce)delete claims.nonce;
      const token=await new SignJWT(claims).setProtectedHeader({alg:'RS256'})
        .sign(entry.options.wrongKey?wrong:privateKey);
      return Response.json({id_token:token,access_token:'synthetic-not-a-session'});
    }});
  function register(value,id,options={}){
    const url=new URL(value);assert.equal(url.origin,ISSUER);assert.equal(url.pathname,'/auth');
    assert.equal(url.searchParams.get('scope'),'openid profile');
    assert.equal(url.searchParams.get('client_id'),BOT);assert.equal(url.searchParams.get('response_type'),'code');
    assert.equal(url.searchParams.get('redirect_uri'),ORIGIN+'/api/browser-login/callback');
    assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    const code='synthetic-code-'+ ++sequence;
    entries.set(code,{id,options,nonce:url.searchParams.get('nonce'),challenge:url.searchParams.get('code_challenge')});
    return new URLSearchParams({code,state:url.searchParams.get('state')});
  }
  return {login,register,exchanges:()=>exchanges};
}
export function cookiePair(value){return value.split(';')[0];}

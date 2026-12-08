const assert = require('node:assert/strict');
const test = require('node:test');
const {handler} = require('../netlify/functions/player-stats.js');
const Core = require('../assets/js/profile-core.js');
const calls=[];
const fixtures={overview:{id:'player-123',name:'schlegbeg',elo:1495,lvl:7},stats:{m:354,w:175,wr:49.4,real_kdr:1.1,avg_kdr:1.2,hsp:48,kdr:888},matches:{segments:[{playerId:'player-123',matchId:'1-match-id',w:'0',gameMode:'5v5',map:'de_mirage',k:24,d:11,a:3,elo:1495,kdr:2.18,hltv:1.65,s:'13 / 8',created_at:1700000000},{playerId:'wrong-player',matchId:'wrong',w:1}]},maps:{segments:[{segment_value:'de_mirage',m:30,w:15,wr:50,real_kdr:1.2}]}};
test('Faceit Analyser maps documented responses, spaces requests, and persists safe player statistics', async()=>{
const result=await handler({httpMethod:'GET',queryStringParameters:{provider:'faceit',account:'schlegbeg'}},{env:{FACEIT_ANALYSER_API_KEY:'test-secret'},fetch:async(url,options)=>{const u=new URL(url); assert.equal(u.hostname,'faceitanalyser.com'); assert.equal(u.searchParams.get('key'),'test-secret');assert.equal(options.redirect,'error');const endpoint=u.pathname.split('/')[2];calls.push({endpoint,at:Date.now()});return {ok:true,json:async()=>fixtures[endpoint]};}});
assert.equal(result.statusCode,200,result.body);assert(!result.body.includes('test-secret'));const body=JSON.parse(result.body);assert.equal(body.dashboard.kd,1.1);assert.equal(body.dashboard.history.length,1);assert.equal(body.dashboard.history[0].result,'loss');assert.equal(body.dashboard.history[0].kills,24);assert.equal(body.dashboard.history[0].score,'13:8');assert.equal(body.dashboard.maps.length,1);
for(let i=1;i<calls.length;i++)assert(calls[i].at-calls[i-1].at>=1000);
assert(Core.sanitizeSnapshot(body,'faceit','schlegbeg'),'new snapshot must survive strict sanitation');
console.log('PASS:4 documented endpoints, spacing, KDA/maps, player identity, correct KD, key redaction, snapshot persistence.');
});

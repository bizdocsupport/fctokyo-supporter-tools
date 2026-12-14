/**
 * FC東京 J1公式日程の自動取込（2026/27専用）。
 * 既存 Code.gs は変更不要。追加ファイルとして貼り付ける。
 * fctJ1Preview → fctJ1Run → fctJ1InstallTrigger の順に実行。
 * fctJ1RemoveTrigger で追加したトリガーのみ停止。
 * 試合・イベントIDを維持し、既存イベントのみ更新。新規作成・削除なし。
 */

function fctJ1Key_(round, opponent, side) {
  const normalize = v => String(v || "").normalize("NFKC").trim();
  return [normalize(round),normalize(opponent),normalize(side).toUpperCase()].join("|");
}

function fctJ1Plan_(rows, matches, today) {
  const source = new Map(), duplicates = new Set(), masterCounts = new Map();
  const norm = v => String(v || "").normalize("NFKC").trim();
  const eligible = r => norm(r.team)==="TOP" && norm(r.competition)==="J1リーグ" &&
    /^TOP-20(?:26|27)-J1-\d{2}$/.test(norm(r.match_id));
  const enabled = r => ["true","1","yes","on","有効"].includes(norm(r.enabled).toLowerCase());
  for (const r of rows) {
    if (!eligible(r)) continue;
    const key = fctJ1Key_(r.round,r.opponent,r.home_away);
    masterCounts.set(key,(masterCounts.get(key)||0)+1);
  }
  for (const m of matches) {
    if (norm(m.season)!=="2026/27" || norm(m.competition_group)!=="J1リーグ") continue;
    if (!/^第\d+節$/.test(norm(m.round_name)) || !["HOME","AWAY"].includes(norm(m.side)) || !norm(m.opponent)) continue;
    const key = fctJ1Key_(m.round_name,m.opponent,m.side);
    if (source.has(key)) duplicates.add(key);
    source.set(key,m);
  }
  const result = [];
  for (const r of rows) {
    if (!eligible(r) || !enabled(r) || ["中止","延期","開催未定"].includes(norm(r.status))) continue;
    const key = fctJ1Key_(r.round,r.opponent,r.home_away);
    if (duplicates.has(key) || masterCounts.get(key)!==1 || !source.has(key)) continue;
    const m = source.get(key);
    const dt = /^((?:2026|2027)-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d):00\+09:00$/.exec(String(m.kickoff || ""));
    if (!dt || dt[1]<today || dt[1]<"2026-08-01" || dt[1]>"2027-06-30" || !Number.isFinite(Date.parse(m.kickoff))) continue;
    const round = Number(norm(r.round).replace(/\D/g,""));
    if (round!==Number(norm(r.match_id).slice(-2))) continue;
    const venue = norm(m.stadium);
    const desired = {status:"確定",candidate_start:"",candidate_end:"",candidate_dates:"",confirmed_date:dt[1],kickoff:dt[2]+":"+dt[3]};
    if (venue && !["未定","or","-"].includes(venue)) desired.venue=venue;
    if (["開催日・キックオフ時刻などの詳細は12月上旬発表予定。","キックオフ時刻未定。詳細は12月上旬発表予定。"].includes(norm(r.note))) desired.note="";
    const changes = Object.fromEntries(Object.entries(desired).filter(([k,v])=>norm(r[k])!==norm(v)));
    result.push({matchId:r.match_id,rowNumber:r.rowNumber,eventId:norm(r.calendar_event_id),changes,day:dt[1],kickoff:desired.kickoff});
  }
  return result;
}

function fctJ1Preview() {
  return fctJ1Process_(true);
}

function fctJ1Run() {
  return fctJ1Process_(false);
}

function fctJ1InstallTrigger() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss || !ss.getSheetByName("schedule")) throw new Error("日程マスターから実行してください。");
  PropertiesService.getScriptProperties().setProperty("FCT_J1_AUTO_SHEET_ID",ss.getId());
  fctJ1RemoveTrigger();
  ScriptApp.newTrigger("fctJ1Run").timeBased().everyHours(6).create();
  console.log("J1公式日程の自動取込を6時間ごとに設定しました。既存トリガーは維持しています。");
}

function fctJ1RemoveTrigger() {
  ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==="fctJ1Run").forEach(t=>ScriptApp.deleteTrigger(t));
}

function fctJ1Process_(preview) {
  const lock=LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error("別の同期処理が実行中です。");
  try {
    const props=PropertiesService.getScriptProperties();
    const id=props.getProperty("FCT_J1_AUTO_SHEET_ID");
    const ss=id?SpreadsheetApp.openById(id):SpreadsheetApp.getActiveSpreadsheet();
    if (!ss || ss.getSpreadsheetTimeZone()!=="Asia/Tokyo" || Session.getScriptTimeZone()!=="Asia/Tokyo") throw new Error("日程マスターとGASのタイムゾーンをAsia/Tokyoに設定してください。");
    const sheet=ss.getSheetByName("schedule");
    if (!sheet || sheet.getLastRow()<2) throw new Error("scheduleシートがありません。");
    const values=sheet.getDataRange().getValues();
    const headers=values[0].map(String);
    validateHeaders_(headers);
    const index=createIndex_(headers);
    const rows=values.slice(1).map((r,i)=>Object.assign({rowNumber:i+2},Object.fromEntries(headers.map((h,j)=>[h,serializeValue_(r[j],h)]))));
    const url="https://raw.githubusercontent.com/bizdocsupport/fctokyo-supporter-tools/main/docs/data/ticket-data.json";
    const response=UrlFetchApp.fetch(url,{muteHttpExceptions:true});
    if (response.getResponseCode()!==200) throw new Error("公式日程データ取得失敗: HTTP "+response.getResponseCode());
    const data=JSON.parse(response.getContentText("UTF-8"));
    if (!Array.isArray(data.matches) || data.matches.length<18) throw new Error("日程データが不足しています。更新しません。");
    const latest=Date.parse(data.metadata && data.metadata.last_updated || "");
    const age=Date.now()-latest;
    if (!Number.isFinite(latest)||age< -3600000||age>72*3600000) throw new Error("日程データが古い、または更新時刻が不正です。更新しません。");
    const today=Utilities.formatDate(new Date(),"Asia/Tokyo","yyyy-MM-dd");
    const plan=fctJ1Plan_(rows,data.matches,today);
    const settings=getSettings_();
    const cal=CalendarApp.getCalendarById(settings.TOP_CALENDAR_ID);
    if (!cal) throw new Error("TOPカレンダーを取得できません。");
    const report={preview:preview,matched:plan.length,sheetChanges:0,eventChanges:0,skipped:[],details:[]};
    const idCounts=new Map();
    for (const r of rows) {const k=String(r.calendar_event_id||"").trim();if(k)idCounts.set(k,(idCounts.get(k)||0)+1);}
    for (const p of plan) {
      if (!p.eventId || idCounts.get(p.eventId)!==1) {report.skipped.push(p.matchId+": イベントID空欄または重複");continue;}
      const event=cal.getEventById(p.eventId);
      if (!event || !String(event.getDescription()||"").split(/\r?\n/).includes("試合ID："+p.matchId)) {report.skipped.push(p.matchId+": 既存イベントの照合失敗（新規作成しない）");continue;}
      const row=values[p.rowNumber-1].slice();
      for (const [k,v] of Object.entries(p.changes)) row[index[k]]=k==="confirmed_date"?parseDate_(v):v;
      const payload=buildEventPayload_(row,index,settings);
      if (payload.allDay || !payload.start || !payload.end) throw new Error("時間指定予定の生成失敗: "+p.matchId);
      const diff={
        time:event.isAllDayEvent()||event.getStartTime().getTime()!==payload.start.getTime()||event.getEndTime().getTime()!==payload.end.getTime(),
        title:event.getTitle()!==payload.title,
        description:event.getDescription()!==payload.description,
        location:(event.getLocation()||"")!==(payload.location||"")
      };
      const changedSheet=Object.keys(p.changes).length>0;
      const changedEvent=Object.values(diff).some(Boolean);
      if (!changedSheet&&!changedEvent) continue;
      if (changedSheet) report.sheetChanges++;
      if (changedEvent) report.eventChanges++;
      report.details.push({match:p.matchId,date:p.day,kickoff:p.kickoff,sheet:p.changes,event:diff});
      if (preview) continue;
      // Do not create/delete an event. On a partial failure, the next run
      // compares the actual event again and retries even if the sheet matches.
      try {
        for (const [k,v] of Object.entries(p.changes)) sheet.getRange(p.rowNumber,index[k]+1).setValue(k==="confirmed_date"?parseDate_(v):v);
        if (diff.time) event.setTime(payload.start,payload.end);
        if (diff.title) event.setTitle(payload.title);
        if (diff.description) event.setDescription(payload.description);
        if (diff.location) event.setLocation(payload.location||"");
        sheet.getRange(p.rowNumber,index.last_synced+1).setValue(new Date());
        sheet.getRange(p.rowNumber,index.sync_result+1).setValue("J1公式日程自動更新："+payload.title);
      } catch (e) {
        sheet.getRange(p.rowNumber,index.sync_result+1).setValue("ERROR: J1公式日程自動更新 "+e.message);
        console.log(JSON.stringify(report));
        throw e;
      }
    }
    if (!preview) SpreadsheetApp.flush();
    console.log(JSON.stringify(report,null,2));
    return report;
  } finally { lock.releaseLock(); }
}

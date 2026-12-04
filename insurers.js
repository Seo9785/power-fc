// 보험사 GA 전산 주소 · 콜센터 (출처: insuportal.com, 2026-12-01 접속 확인)
// 5번째 값 'down' = 인슈포탈 주소로 접속이 안 됨 (새 주소 확인 필요). 운영자는 앱에서 주소를 고칠 수 있음(branch_settings.insurer_links)
window.INSURERS = [
  ['life','미래에셋생명','http://www.loveageplan.com/','1588-0220','hours:09:00~23:00'],   // 밤 11시~아침 9시는 원래 접속 안 됨
  ['life','신한라이프','https://ga.shinhanlife.co.kr/colgism001m.msv','1588-5580'],
  ['life','흥국생명','https://sales.heungkuklife.co.kr/','1588-2288'],
  ['life','삼성생명','http://ga.samsunglife.com','1588-3114'],
  ['life','한화생명','https://hmp.hanwhalife.com/online/ga','1588-6363'],
  ['life','교보생명','https://ga.kyobo.com','1588-1001'],
  ['life','KB라이프','https://sfa.kblife.co.kr/','1588-9922'],
  ['life','iM라이프','https://fgs.imlifeins.co.kr:8443/index.jsp','1588-4770'],
  ['life','메트라이프','http://metplus.metlife.co.kr/','1588-9600'],
  ['life','DB생명','https://etopia.idblife.com/','1588-3131'],
  ['life','ABL생명','https://ga.abllife.co.kr/','1588-6500'],
  ['life','동양생명','https://1004.myangel.co.kr/','1577-1004'],
  ['life','라이나생명','https://ga.lina.co.kr','1588-0058'],
  ['life','NH농협생명','https://sfa.nhlife.co.kr:8443/websquare/websquare.jsp#w2xPath=/ui/sf/sc/SFSC0100M00.xml','1544-4000'],
  ['life','처브라이프','https://esmart.chubblife.co.kr/','1599-4600'],
  ['life','BNP파리바카디프','http://ga.cardif.co.kr','1688-1118'],
  ['life','푸본현대생명','https://wsfa.hyundailife.com/','1577-3311','down'],
  ['life','하나생명','https://ga.hanalife.co.kr/','1577-1112'],
  ['life','KDB생명','https://sfa.kdblife.co.kr/','1588-4040'],   // 2026-09 'Smart K-Link'로 개편 (예전 kss.kdblife.co.kr 접속 안 됨)
  ['life','AIA생명','https://omni.aia.co.kr/imap/login','1588-9898'],
  ['life','IBK연금보험','https://vpn.ibkinsu.co.kr','1577-4117','down'],
  ['damage','메리츠화재','http://sales.meritzfire.com','1566-7711'],
  ['damage','KB손해보험','http://sales.kbinsure.co.kr','1544-0114'],
  ['damage','한화손해보험','http://portal.hwgeneralins.com','1566-8000'],
  ['damage','DB손해보험','https://www.mdbins.com','1588-0100'],
  ['damage','현대해상','https://sp.hi.co.kr','1588-5656'],
  ['damage','흥국화재','https://salesup.heungkukfire.co.kr','1688-1688'],
  ['damage','삼성화재','https://erp.samsungfire.com/irj/servlet/prt/portal/prtroot/logon.LogonPage','1588-5114'],
  ['damage','라이나손보','https://ga.linagi.com/','1566-5800'],
  ['damage','NH농협손보','https://ss.nhfire.co.kr/','1644-9000'],
  ['damage','하나손해보험','https://sfa.saleshana.com','1566-3000'],
  ['damage','롯데손해보험','http://lottero.lotteins.co.kr','1588-3344'],
  ['damage','MG손해보험','https://mganet.mggeneralins.com','1588-5959'],
  ['damage','AIG손해보험','https://aigen-ga.aig.co.kr','1544-2792'],
];

// 보험사 로고 — 회사 홈페이지 아이콘을 폰에서 바로 받아 씀. 못 받거나 흐리면(32px 미만) 회사 색 글자 배지로 [도메인, 배지 글자, 색]
// 2026-12-04 확인: 아이콘이 깔끔하게 나오는 곳은 절반 정도. 도메인이 비어 있으면 배지만 (MG손보 주소는 예별손보 아이콘이 나와서 뺌)
window.INS_LOGO = {
  '미래에셋생명': ['life.miraeasset.com', '미래', '#f58220'], '신한라이프': ['shinhanlife.co.kr', '신한', '#0046ff'], '흥국생명': ['heungkuklife.co.kr', '흥국', '#d6001c'],
  '삼성생명': ['www.samsunglife.com', '삼성', '#1428a0'], '한화생명': ['www.hanwhalife.com', '한화', '#f37321'], '교보생명': ['kyobo.com', '교보', '#1e5aa8'],
  'KB라이프': ['www.kblife.co.kr', 'KB', '#d9a400'], 'iM라이프': ['imlifeins.co.kr', 'iM', '#00a6a0'], '메트라이프': ['www.metlife.co.kr', 'Met', '#0090da'],
  'DB생명': ['idblife.com', 'DB', '#00a651'], 'ABL생명': ['abllife.co.kr', 'ABL', '#e4002b'], '동양생명': ['myangel.co.kr', '동양', '#e8541e'],
  '라이나생명': ['www.lina.co.kr', '라이나', '#00a3e0'], 'NH농협생명': ['nhlife.co.kr', 'NH', '#0f9d58'], '처브라이프': ['chubblife.co.kr', '처브', '#1a1a1a'],
  'BNP파리바카디프': ['cardif.co.kr', 'BNP', '#00915a'], '푸본현대생명': ['fubonhyundai.com', '푸본', '#0057a8'], '하나생명': ['hanalife.co.kr', '하나', '#009490'],
  'KDB생명': ['kdblife.co.kr', 'KDB', '#004c97'], 'AIA생명': ['aia.co.kr', 'AIA', '#d31145'], 'IBK연금보험': ['ibki.co.kr', 'IBK', '#0d5bab'],
  '메리츠화재': ['meritzfire.com', '메리츠', '#e60012'], 'KB손해보험': ['kbinsure.co.kr', 'KB', '#d9a400'], '한화손해보험': ['hwgeneralins.com', '한화', '#f37321'],
  'DB손해보험': ['www.directdb.co.kr', 'DB', '#00a651'], '현대해상': ['hi.co.kr', '현대', '#f47920'], '흥국화재': ['www.heungkukfire.co.kr', '흥국', '#d6001c'],
  '삼성화재': ['samsungfire.com', '삼성', '#1428a0'], '라이나손보': ['linagi.com', '라이나', '#00a3e0'], 'NH농협손보': ['www.nhfire.co.kr', 'NH', '#0f9d58'],
  '하나손해보험': ['hanainsure.co.kr', '하나', '#009490'], '롯데손해보험': ['lotteins.co.kr', '롯데', '#e60012'], 'MG손해보험': ['', 'MG', '#e2231a'],
  'AIG손해보험': ['www.aig.co.kr', 'AIG', '#001871'],
};

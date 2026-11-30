// 보험사 공식 청구서 위에 글자를 찍는 위치표 (단위 pt, 왼쪽 위 기준 x, 글자 밑줄 y). 1쪽만 채움.
// v = 체크 표시. 원본: 각 보험사 공식 양식 (forms/ 폴더)
window.CLAIM_FORMS = {
  '삼성화재': { file: 'forms/claim_samsungfire.pdf', size: 9, fields: {
    insured: [120, 178], insuredRrnFront: [278, 178], insuredRrnBack: [342, 178], job: [474, 178],
    contractor: [120, 198], contractorRrnFront: [278, 198], contractorRrnBack: [342, 198],
    payee: [185, 218], payeePhone: [305, 218],
    yy: [142, 336], mm: [188, 336], dd: [224, 336], place: [325, 336], story: [120, 356],
    hospital: [120, 376], diagnosis: [325, 376],
    bank: [180, 506], account: [300, 506], holder: [468, 506],
    signY: [82, 666], signM: [120, 666], signD: [146, 666], signInsured: [440, 666], signPayee: [440, 694],
  }, checks: {
    sms: [195.5, 248.5], injury: [151.5, 316], disease: [188.6, 316], firstClaim: [409.4, 316],
    '실손': [94.8, 448], '입원일당': [141.5, 448], '진단': [182, 448], '수술': [223, 448],
  }},
  '한화생명': { file: 'forms/claim_hanwhalife.pdf', size: 9, fields: {
    insured: [120, 151], insuredRrn: [305, 151], job: [120, 168], insuredPhone: [457, 168],
    payee: [120, 229], payeeRrn: [305, 229], payeePhone: [120, 246], relation: [457, 246],
    bank: [152, 302], holder: [258, 302], account: [357, 302],
    when: [168, 381], place: [352, 381], story: [168, 398], hospital: [180, 417],
    signY: [178, 689], signM: [238, 689], signD: [270, 689], signPayee: [384, 689],
  }, checks: {
    transfer: [147, 283], disease: [131, 345], injury: [287, 345],
    '진단': [192, 363], '수술': [224, 363], '입원': [256, 363], '통원': [288, 363], '실손입원': [320, 363], '실손통원': [364, 363],
  }},

  'KB손해보험': { file: 'forms/claim_kbinsure.pdf', size: 9, fields: {
    insured: [110, 109], contractor: [110, 196], job: [507, 131],
    insuredRrn1: { xs: [235, 258.5, 281.5, 305, 328.5, 351.5], y: 109 }, insuredRrn2: { xs: [403.5, 426.5, 450, 473.5, 496.5, 520, 543.5], y: 109 },
    contractorRrn1: { xs: [235, 258.5, 281.5, 305, 328.5, 351.5], y: 196 }, contractorRrn2: { xs: [403.5, 426.5, 450, 473.5, 496.5, 520, 543.5], y: 196 },
    phone: { xs: [139, 162.5, 185, 248.5, 271.5, 295, 318.5, 346.5, 370, 393.5, 416.5], y: 137 },
    payeePhone: { xs: [139, 162.5, 185, 248.5, 271.5, 295, 318.5, 346.5, 370, 393.5, 416.5], y: 254 },
    dateY: { xs: [88, 112, 136, 160], y: 426 }, dateM: { xs: [212, 236], y: 426 }, dateD: { xs: [284, 308], y: 426 },
    place: [412, 431], story: [72, 462], hospital: [412, 457], diagnosis: [412, 482],
    bank: [104, 665], account: [238, 665], holder: [500, 665],
    signY: [38, 767], signM: [90, 767], signD: [124, 767], signName: [190, 767],
  }, checks: { toInsured: [204, 227], injury: [97, 397], disease: [170, 397], traffic: [246, 397] }},
  'DB손해보험': { file: 'forms/claim_dbins.pdf', size: 9, fields: {
    insured: [148, 146], insuredRrn: [288, 146], job: [472, 171], payeePhone: [148, 238],
    yy: [124, 373], mm: [166, 373], dd: [198, 373], diagnosis: [376, 373], place: [148, 399], hospital: [376, 399], story: [148, 423],
    account: [172, 554], bank: [372, 554], holder: [472, 554],
    signY: [88, 692], signM: [145, 692], signD: [195, 692], signInsured: [432, 692], signPayee: [432, 726],
  }, checks: { notMedicaid: [519, 146], toInsured: [170, 215], injury: [128, 348], disease: [169, 348], firstClaim: [404, 348],
    '입원': [44, 512], '통원': [78, 512], '수술': [110, 512], '진단': [146, 512] }},
  '메리츠화재': { file: 'forms/claim_meritz.pdf', size: 9, fields: {
    contractor: [95, 110], insured: [95, 137], payee: [95, 216], job: [440, 164],
    contractorRrn1: { xs: [243, 267, 291, 315, 339, 363], y: 111 }, contractorRrn2: { xs: [400, 424, 448, 472, 496, 520, 544], y: 111 },
    insuredRrn1: { xs: [243, 267, 291, 315, 339, 363], y: 138 }, insuredRrn2: { xs: [400, 424, 448, 472, 496, 520, 544], y: 138 },
    payeePhone: { xs: [243, 268, 293, 330, 354, 378, 402, 439, 463, 487, 511], y: 219 },
    dateY: { xs: [86, 110, 134, 158], y: 418 }, dateM: { xs: [197, 221], y: 418 }, dateD: { xs: [260, 284], y: 418 },
    story: [70, 448], place: [400, 448], diagnosis: [70, 472], hospital: [380, 472],
    bank: [70, 623], holder: [216, 623],
    accountDigits: { xs: [92, 116, 140, 164, 187, 210, 234, 258, 282, 307, 332, 356, 381, 407, 433, 457.5], y: 653 },
    signY: [141, 767], signM: [190, 767], signD: [219, 767], signName: [372, 767],
  }, checks: { disease: [83, 371], injury: [218, 371], '입원': [78, 391], '통원': [128, 391], '수술': [178, 391], '진단': [228, 391] }},
  '현대해상': { file: 'forms/claim_hyundai.pdf', size: 9, fields: {
    insured: [125, 240], insuredRrn: [262, 240], job: [125, 257], contractor: [125, 280], contractorRrn: [262, 280],
    payee: [125, 300], payeePhone: [290, 300],
    yy: [128, 407], mm: [172, 407], dd: [224, 407], story: [140, 451], hospital: [385, 452],
    bank: [92, 628], account: [240, 628], holder: [482, 628],
    signYY: [128, 713], signM: [170, 713], signD: [215, 713], signName: [405, 713],
  }, checks: { toInsured: [132.5, 325], firstClaim: [389, 408], disease: [92.5, 431], injury: [170, 431], '입원': [389, 431], '통원': [451.8, 431],
    '실손': [85.3, 531], '입원일당': [138.2, 531], '진단': [183, 531], '수술': [219.7, 531] }},
  '한화손해보험': { file: 'forms/claim_hanwhageneral.pdf', size: 9, fields: {
    insured: [125, 130], job: [125, 196],
    insuredRrn1: { xs: [125.3, 143.9, 162.6, 181.2, 199.9, 218.5], y: 155 }, insuredRrn2: { xs: [247.5, 266.1, 284.8, 303.4, 322.1, 340.7, 359.4], y: 155 },
    phone: { xs: [125.3, 143.9, 162.6, 191.5, 210.2, 228.8, 247.5, 276.4, 295.1, 313.7, 332.4], y: 176 },
    dateY: { xs: [125.3, 143.9, 162.6, 181.2], y: 309 }, dateM: { xs: [214.3, 232.9], y: 309 }, dateD: { xs: [266.0, 284.7], y: 309 },
    place: [420, 308], story: [125, 398], hospital: [415, 398],
    bank: [125, 523], holder: [125, 545],
    accountDigits: { xs: [308.1, 326.8, 345.4, 364.1, 382.7, 401.4, 420.0, 438.7, 457.3, 476.0, 494.6, 513.3, 531.9, 550.6], y: 524 },
    holderRrn1: { xs: [308.1, 327.2, 346.3, 365.3, 384.4, 403.5], y: 546 }, holderRrn2: { xs: [433.2, 452.3, 471.4, 490.5, 509.5, 528.6, 547.7], y: 546 },
    signY: [120, 716], signM: [188, 716], signD: [238, 716], signName: [430, 716],
  }, checks: { disease: [121.5, 343], injury: [185.7, 343], '실손': [120, 382], '일당': [232.4, 382], '수술': [277, 382], '진단': [330.4, 382] }},
  '흥국화재': { file: 'forms/claim_heungkukfire.pdf', size: 9, fields: {
    insured: [170, 127], insuredRrn: [400, 127], phone: [170, 149], job: [400, 149],
    payee: [170, 193], relation: [400, 193], payeePhone: [170, 215],
    when: [112, 289], place: [362, 289], story: [112, 312], diagnosis: [112, 335], hospital: [400, 335],
    bank: [187, 431], account: [312, 431], holder: [505, 431],
    signY: [172, 742], signM: [232, 742], signD: [285, 742], signName: [425, 742],
  }, checks: { disease: [133.5, 269], injury: [174.2, 269], firstClaim: [389.3, 269], '실손': [107.8, 400], '일당': [161, 400], '진단': [191.8, 400], '수술': [230, 400] }},
  'ABL생명': { file: 'forms/claim_abl.pdf', size: 8.5, fields: {
    insured: [128, 104], insuredRrn: [278, 104], job: [128, 121], insuredPhone: [456, 121],
    payee: [128, 154], payeeRrn: [278, 154], relation: [165, 171], payeePhone: [456, 171],
    bank: [181, 228], holder: [274, 228], account: [392, 228],
    signYY: [101, 624], signM: [133, 624], signD: [166, 624], signName: [318, 624],
    diagnosis: [340, 201, 1], yy: [138, 519, 1], mm: [200, 519, 1], dd: [252, 519, 1], place: [118, 541, 1], story: [210, 564, 1],
  }, checks: { disease: [121, 221, 1], injury: [121, 241, 1], '입원': [121, 291, 1], '통원': [121, 341, 1], '수술': [121, 391, 1], '진단': [121, 420, 1] }},
  '라이나생명': { file: 'forms/claim_lina.pdf', size: 8.5, fields: {
    insured: [80, 182], insuredRrn: [212, 182], phone: [405, 182],
    contractor: [80, 243], contractorRrn: [212, 243], contractorPhone: [405, 243], job: [82, 265],
    bank: [112, 338], account: [242, 338],
    dateY: [188, 528], dateM: [246, 528], dateD: [290, 528], story: [150, 547],
    signY: [440, 752], signM: [488, 752], signD: [525, 752], signInsured: [110, 777], signPayee: [110, 797],
  }, checks: { relSelf: [407.5, 304], ownerSelf: [407.5, 338.5], disease: [102, 483], injury: [245, 483],
    '진단': [174.6, 499], '수술': [271.4, 499], '입원': [307.7, 499], '통원': [345.8, 499], '실손': [382.1, 499] }},
};

// 고객등록(정보관리·가입설계) 동의서: 이름·날짜·담당자만 채움. '동의함' 체크와 서명은 고객이 직접.
window.CONSENT_FORMS = {
  '미래에셋생명': { file: 'forms/consent_miraeasset.pdf', fax: '02-6210-7913', note: '1장·2장 모두 보내기 (발행번호가 정원님 FC코드로 찍힌 양식)', fields: {
    yyyy: [212, 694, 0], mm: [280, 694, 0], dd: [310, 694, 0], name: [432, 743, 0],
    yy2: [262, 516, 1], mm2: [300, 516, 1], dd2: [332, 516, 1], name2: [420, 577, 1],
  }},
  'ABL생명': { file: 'forms/consent_abl.pdf', fields: {
    yy: [139, 635, 2], mm: [195, 635, 2], dd: [255, 635, 2], name: [108, 678, 2], relation: [256, 678, 2],
    fcOrg: [452, 774, 2], fcName: [400, 792, 2],
  }},
  '삼성화재': { file: 'forms/consent_samsungfire.pdf', fields: {
    name: [168, 772, 2], yy: [437, 772, 2], mm: [468, 772, 2], dd: [500, 772, 2],
  }},
};

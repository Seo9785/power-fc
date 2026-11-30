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
};

import { define, field, metric, optionalPrice, type Text } from './model';

const syp: Text = ['ل.س', 'SYP'];
const watts: Text = ['واط', 'W'];
const kWh: Text = ['ك.و.س', 'kWh'];
const hours: Text = ['ساعة', 'h'];
const litres: Text = ['لتر', 'L'];
const squareMetres: Text = ['م²', 'm²'];
const percent: Text = ['٪', '%'];
const btuPerHour: Text = ['BTU/h', 'BTU/h'];

const electricityPrice = optionalPrice(
  ['سعر الكهرباء', 'Electricity rate'],
  ['ل.س/ك.و.س', 'SYP/kWh'],
  1_000_000,
);

function cost(label: Text, quantity: number, rate: number) {
  return rate > 0 ? [metric(label, quantity * rate, syp)] : [];
}

// Keep floating point noise at an exact multiple from adding a whole panel or tank.
function wholeUnits(amount: number) {
  return Math.ceil(amount - 4 * Number.EPSILON * amount);
}

// ENERGY STAR room AC sizing for 8 ft ceilings. Each lower bound is inclusive.
// https://www.energystar.gov/products/room_air_conditioners
const coolingBands: [minimumSquareFeet: number, btuPerHour: number][] = [
  [100, 5000],
  [150, 6000],
  [250, 7000],
  [300, 8000],
  [350, 9000],
  [400, 10000],
  [450, 12000],
  [550, 14000],
  [700, 18000],
  [1000, 21000],
  [1200, 23000],
  [1400, 24000],
  [1500, 30000],
  [2000, 34000],
];

function roomCooling(area: number) {
  const squareFeet = area / 0.3048 ** 2;
  let capacity = 0;
  for (const [minimum, btu] of coolingBands) {
    if (squareFeet < minimum) break;
    capacity = btu;
  }
  return capacity;
}

// Use the smallest currency unit before subtracting near-equal annual amounts.
function annualSavings(monthly: number, maintenance: number) {
  return (12 * Math.round(monthly * 100) - Math.round(maintenance * 100)) / 100;
}

// FAO: 1 mm over 1 m² = 1 L. https://www.fao.org/4/R4082E/r4082e05.htm
// Gross irrigation requirement: https://www.fao.org/4/t7202e/t7202e06.htm
function weeklyIrrigation(area: number, depth: number, rain: number, efficiency: number) {
  return (area * Math.max(0, depth - rain)) / (efficiency / 100);
}

export const utilities = [
  // Daily PV estimate, NREL example on p. 14: https://www.nrel.gov/docs/fy24osti/90582.pdf
  define({
    slug: 'solar-panels',
    group: 'energy',
    service: 'solar-energy',
    title: ['عدد ألواح الطاقة الشمسية', 'Solar panel count'],
    description: [
      'قدّر عدد الألواح اللازمة لتغطية استهلاكك اليومي، وقدرة المنظومة ومساحة الألواح قبل طلب عرض تركيب.',
      'Estimate how many solar panels cover your daily use, their combined power and the panel area before requesting a quote.',
    ],
    method: [
      'نضرب قدرة اللوح بساعات ذروة الشمس ونخصم الفاقد. نقسم الطاقة اليومية المطلوبة على إنتاج اللوح ونقرّب العدد إلى الأعلى.',
      'Multiply panel power by peak sun hours and deduct system losses. Divide daily demand by this yield and round up to whole panels.',
    ],
    tip: [
      'استخدم ساعات الذروة لموقعك والفصل المطلوب، فهي تختلف عن طول النهار. المساحة تخص الألواح وحدها. اطلب معاينة الظل والمسافات وتخزين الطاقة ليلًا.',
      'Peak sun hours vary by site and season and differ from daylight hours. Area excludes spacing. Ask an installer to check shading, clearances and overnight storage.',
    ],
    fields: {
      daily: field(['الاستهلاك اليومي المطلوب', 'Daily energy needed'], kWh, 8, 0.1, 1000),
      panelPower: field(['قدرة اللوح الواحد', 'Power per panel'], watts, 550, 10, 1500),
      sun: field(['ساعات ذروة الشمس يوميًا', 'Daily peak sun hours'], hours, 5, 0.1, 12),
      losses: field(['فاقد المنظومة', 'System losses'], percent, 20, 0, 90),
      panelArea: field(['مساحة اللوح الواحد', 'Area per panel'], squareMetres, 2.6, 0.01, 10),
    },
    calculate: ({ daily, panelPower, sun, losses, panelArea }) => {
      const yieldPerPanel = (panelPower * sun * (1 - losses / 100)) / 1000;
      const count = wholeUnits(daily / yieldPerPanel);
      return [
        metric(['عدد الألواح', 'Panels needed'], count, ['لوح', 'panels'], 0),
        metric(
          ['القدرة الاسمية', 'Rated array power'],
          (count * panelPower) / 1000,
          ['ك.و ذروة', 'kWp'],
          3,
        ),
        metric(['الإنتاج اليومي المتوقع', 'Expected daily output'], count * yieldPerPanel, kWh),
        metric(['مساحة الألواح', 'Panel area'], count * panelArea, squareMetres),
      ];
    },
  }),
  // Real capacity varies with discharge rate: https://www.victronenergy.com/media/pg/BMV-702/en/battery-capacity-and-peukert-exponent.html
  define({
    slug: 'battery-runtime',
    group: 'energy',
    service: 'solar-energy',
    title: ['مدة تشغيل البطارية', 'Battery runtime'],
    description: [
      'كم ساعة تشغّل البطارية أجهزة المنزل عند انقطاع الكهرباء؟ أدخل سعة مجموعة البطاريات والحمل المتوسط وكفاءة الإنفرتر.',
      'Estimate how long a battery bank can power your appliances during an outage using capacity, average load and inverter efficiency.',
    ],
    method: [
      'نضرب الجهد بالسعة لنحصل على الطاقة بالواط الساعي، ثم نطبّق نسبة الطاقة القابلة للاستخدام وكفاءة الإنفرتر ونقسم على الحمل.',
      'Multiply voltage by amp-hours to get watt-hours. Apply the usable fraction and inverter efficiency, then divide by the average load.',
    ],
    tip: [
      'أدخل مواصفات المجموعة كاملة ونسبة الطاقة المتاحة فوق حدّ التفريغ المحدّد من المصنّع. العمر والحرارة ومعدل التفريغ تؤثّر في المدة. تحقّق من قدرة الإقلاع مع فنّي.',
      'Use whole-bank ratings and the charge available above the manufacturer’s discharge limit. Age, temperature and discharge rate affect runtime. Have a technician check starting loads.',
    ],
    fields: {
      voltage: field(['جهد مجموعة البطاريات', 'Bank voltage'], ['فولت', 'V'], 24, 1, 1000),
      capacity: field(['سعة المجموعة', 'Bank capacity'], ['أمبير ساعي', 'Ah'], 200, 1, 10_000),
      usable: field(['نسبة الطاقة المتاحة', 'Usable energy fraction'], percent, 80, 1, 100),
      efficiency: field(['كفاءة الإنفرتر', 'Inverter efficiency'], percent, 90, 1, 100),
      load: field(['متوسط حمل الأجهزة', 'Average appliance load'], watts, 600, 1, 100_000),
    },
    calculate: ({ voltage, capacity, usable, efficiency, load }) => {
      const rated = voltage * capacity;
      const delivered = rated * (usable / 100) * (efficiency / 100);
      return [
        metric(['مدة التشغيل التقديرية', 'Estimated runtime'], delivered / load, hours),
        metric(['الطاقة الاسمية', 'Rated energy'], rated / 1000, kWh, 3),
        metric(
          ['الطاقة المتاحة للأجهزة', 'Energy delivered to appliances'],
          delivered / 1000,
          kWh,
          3,
        ),
      ];
    },
  }),
  // Simple payback: https://www.energy.gov/documents/webcast2009-0416projectfinancingpdf
  define({
    slug: 'solar-payback',
    group: 'energy',
    service: 'solar-energy',
    title: ['استرداد تكلفة الطاقة الشمسية', 'Solar payback period'],
    description: [
      'قارن تكلفة شراء وتركيب منظومة شمسية بما توفّره من فواتير الكهرباء أو وقود المولدة بعد خصم الصيانة السنوية.',
      'Compare the installed cost of solar with savings on electricity or generator fuel after annual maintenance.',
    ],
    method: [
      'نضرب متوسط التوفير الشهري في 12 ونطرح الصيانة السنوية، ثم نقسم تكلفة الشراء والتركيب على صافي التوفير السنوي.',
      'Multiply average monthly savings by 12 and subtract annual maintenance. Divide installed cost by the resulting annual savings.',
    ],
    tip: [
      'الأرقام مثال حسابي. استبدلها بعرضك ومتوسط التوفير عبر الفصول. يفترض التقدير ثبات الأسعار ولا يشمل التمويل أو تراجع الإنتاج أو استبدال البطاريات.',
      'Replace the sample amounts with your quote and average savings across seasons. Prices are held constant. Financing, output degradation and battery replacements are excluded.',
    ],
    fields: {
      installed: field(
        ['تكلفة الشراء والتركيب', 'Total installed cost'],
        syp,
        120_000,
        0.01,
        999_999_999,
      ),
      monthly: field(
        ['التوفير الشهري قبل الصيانة', 'Monthly savings before maintenance'],
        syp,
        2000,
        0,
        99_999_999,
      ),
      maintenance: optionalPrice(['الصيانة السنوية', 'Annual maintenance'], syp, 999_999_999),
    },
    validate: ({ monthly, maintenance }) =>
      annualSavings(monthly, maintenance) <= 0
        ? {
            field: 'maintenance',
            message: [
              'لا يمكن استرداد التكلفة بهذه القيم لأن التوفير السنوي لا يتجاوز الصيانة.',
              'There is no payback at these amounts because annual savings do not exceed maintenance.',
            ],
          }
        : null,
    calculate: ({ installed, monthly, maintenance }) => {
      const net = annualSavings(monthly, maintenance);
      return [
        metric(['فترة الاسترداد البسيطة', 'Simple payback period'], installed / net, [
          'سنة',
          'years',
        ]),
        metric(
          ['التوفير السنوي قبل الصيانة', 'Annual savings before maintenance'],
          monthly * 12,
          syp,
        ),
        metric(['صافي التوفير السنوي', 'Net annual savings'], net, syp),
      ];
    },
  }),
  define({
    slug: 'appliance-cost',
    group: 'energy',
    service: 'appliance-repair',
    title: ['استهلاك الأجهزة وتكلفة الكهرباء', 'Appliance electricity cost'],
    description: [
      'احسب استهلاك جهاز منزلي أو عدة أجهزة متماثلة بالكيلوواط الساعي، وأدخل سعر الشريحة لتقدير تكلفتها خلال فترة الفاتورة.',
      'Calculate electricity use for one appliance or several identical units. Enter your tariff to estimate their cost over a billing period.',
    ],
    method: [
      'نضرب القدرة بالواط في عدد الأجهزة وساعات التشغيل والأيام، ثم نقسم على ألف. نضرب الناتج بسعر الكيلوواط الساعي عند إدخاله.',
      'Multiply watts by the number of appliances, hours per day and days, then divide by 1,000. Multiply by your electricity rate if provided.',
    ],
    tip: [
      'للبراد أو المكيف، استخدم متوسط القدرة الفعلية خلال الساعات المدخلة. التقدير يطبّق سعرًا واحدًا ولا يشمل رسوم الفاتورة الثابتة.',
      'For cycling appliances like fridges or ACs, use average power during the hours entered. One rate applies throughout and fixed fees are excluded.',
    ],
    fields: {
      power: field(
        ['متوسط قدرة الجهاز الواحد', 'Average power per appliance'],
        watts,
        1000,
        0.1,
        100_000,
      ),
      count: field(
        ['عدد الأجهزة المتماثلة', 'Identical appliances'],
        ['جهاز', 'units'],
        1,
        1,
        100,
        true,
      ),
      hoursPerDay: field(['التشغيل يوميًا', 'Daily runtime'], hours, 3, 0.01, 24),
      days: field(['أيام التشغيل', 'Days in use'], ['يوم', 'days'], 30, 1, 366, true),
      price: electricityPrice,
    },
    calculate: ({ power, count, hoursPerDay, days, price }) => {
      const daily = (power * count * hoursPerDay) / 1000;
      const total = daily * days;
      return [
        metric(['استهلاك الفترة', 'Period consumption'], total, kWh, 3),
        metric(['استهلاك اليوم الواحد', 'Daily consumption'], daily, kWh, 3),
        ...cost(['تكلفة الفترة', 'Period cost'], total, price),
      ];
    },
  }),
  define({
    slug: 'ac-capacity',
    group: 'energy',
    service: 'ac-repair',
    title: ['قدرة تكييف الغرفة', 'Room AC capacity'],
    description: [
      'قارن قدرة التبريد التقديرية لغرفة واحدة بحسب مساحتها وعدد الأشخاص فيها ومدى تعرّضها للشمس قبل اختيار المكيف.',
      'Compare cooling capacity for a single room by floor area, regular occupants and sun exposure before choosing an air conditioner.',
    ],
    method: [
      'نحوّل المساحة إلى قدم مربعة ونستخدم جدول ENERGY STAR لسقف بارتفاع 2.44 م. نعدّل القدرة الأساسية بنحو 10٪ للشمس أو الظل، ثم نضيف 600 وحدة حرارية في الساعة لكل شخص بعد الثاني.',
      'We convert floor area to square feet and use the ENERGY STAR chart for a 2.44 m ceiling. Adjust base capacity by 10% for sun or shade, then add 600 BTU/h per person beyond two.',
    ],
    tip: [
      'للمطبخ، أضف 4,000 وحدة حرارية في الساعة إلى قدرة التبريد المناسبة للتعرّض للشمس. اطلب من فنّي حساب الحمل الحراري وفق المناخ والعزل وارتفاع السقف.',
      'For a kitchen, add 4,000 BTU/h to the cooling capacity for your sun exposure. Ask a technician to check the cooling load for your climate, insulation and ceiling height.',
    ],
    fields: {
      area: field(['مساحة أرضية الغرفة', 'Room floor area'], squareMetres, 24, 9.3, 232.25),
      people: field(['عدد الأشخاص عادةً', 'Regular occupants'], ['شخص', 'people'], 2, 1, 50, true),
    },
    calculate: ({ area, people }) => {
      const base = roomCooling(area);
      const extra = Math.max(0, people - 2) * 600;
      return [
        metric(['تعرّض عادي للشمس', 'Average sun exposure'], base + extra, btuPerHour, 0),
        metric(['ظل كثيف', 'Heavy shade'], base * 0.9 + extra, btuPerHour, 0),
        metric(['شمس قوية', 'Very sunny'], (base * 11) / 10 + extra, btuPerHour, 0),
      ];
    },
  }),
  define({
    slug: 'led-savings',
    group: 'energy',
    service: 'electrical',
    title: ['توفير إنارة LED', 'LED lighting savings'],
    description: [
      'قارن استهلاك المصابيح الحالية بإنارة LED بنفس السطوع وقدّر ما توفّره من الكهرباء سنويًا بحسب ساعات الإضاءة.',
      'Compare the energy use of existing bulbs and equally bright LEDs. Estimate yearly savings from your daily lighting hours.',
    ],
    method: [
      'نضرب فرق القدرة بين المصباحين بعدد المصابيح وساعات الإضاءة و365 يومًا، ونقسم على ألف للحصول على التوفير السنوي بالكيلوواط الساعي.',
      'Multiply the wattage difference by the bulb count, daily lighting hours and 365 days. Divide by 1,000 to get annual savings in kWh.',
    ],
    tip: [
      'قارن السطوع باللومن على العبوتين واستخدم الاستطاعة الفعلية بالواط. التوفير يخص استهلاك الكهرباء فقط ولا يخصم سعر شراء المصابيح.',
      'Match lumen ratings and use actual watts on each package. Savings cover electricity use only and exclude bulb purchase costs.',
    ],
    fields: {
      current: field(['قدرة المصباح الحالي', 'Current bulb power'], watts, 60, 0.1, 2000),
      led: field(['قدرة مصباح LED', 'LED bulb power'], watts, 9, 0.1, 2000),
      count: field(['عدد المصابيح', 'Bulb count'], ['مصباح', 'bulbs'], 8, 1, 1000, true),
      hoursPerDay: field(['مدة الإضاءة يوميًا', 'Daily lighting time'], hours, 5, 0.01, 24),
      price: electricityPrice,
    },
    validate: ({ current, led }) =>
      led >= current
        ? {
            field: 'led',
            message: [
              'لا ينخفض الاستهلاك ما لم تكن قدرة المصباح البديل أقل من الحالي.',
              'The replacement must use fewer watts to save electricity.',
            ],
          }
        : null,
    calculate: ({ current, led, count, hoursPerDay, price }) => {
      const factor = (count * hoursPerDay * 365) / 1000;
      const savings = (current - led) * factor;
      return [
        metric(['توفير الكهرباء سنويًا', 'Annual energy savings'], savings, kWh, 3),
        metric(['الاستهلاك السنوي الحالي', 'Current annual use'], current * factor, kWh, 3),
        metric(['الاستهلاك السنوي مع LED', 'Annual LED use'], led * factor, kWh, 3),
        ...cost(['قيمة التوفير السنوي', 'Annual cost savings'], savings, price),
      ];
    },
  }),
  define({
    slug: 'water-tank',
    group: 'care',
    service: 'plumbing',
    title: ['سعة خزان المياه', 'Water tank capacity'],
    description: [
      'قدّر سعة تخزين المياه التي تحتاجها الأسرة بين فترتي ضخ وعدد الخزانات المتماثلة لتغطية الاستهلاك والاحتياط.',
      'Estimate household water storage between refills and the number of identical tanks needed to cover use and a reserve.',
    ],
    method: [
      'نضرب استهلاك الفرد اليومي بعدد الأشخاص والأيام ونضيف نسبة الاحتياط، ثم نقسم على السعة القابلة للاستخدام ونقرّب عدد الخزانات إلى الأعلى.',
      'Multiply daily use per person by household size and days, then add the reserve percentage. Divide by usable capacity and round the tank count up.',
    ],
    tip: [
      'قدّر الاستهلاك من قراءات منزلك. السعة الفعلية قد تقل عن الاسمية بسبب موضع المخرج. اطلب من مختص فحص تحمّل موقع التركيب قبل وضع الخزان.',
      'Use household meter readings. The outlet position may reduce usable capacity. Have a professional check the site’s load capacity before installation.',
    ],
    fields: {
      people: field(['عدد أفراد الأسرة', 'Household size'], ['شخص', 'people'], 4, 1, 100, true),
      perPerson: field(['استهلاك الفرد يوميًا', 'Daily use per person'], litres, 100, 1, 1000),
      days: field(['الفترة بين تعبئتين', 'Time between refills'], ['يوم', 'days'], 3, 0.1, 90),
      reserve: field(['احتياطي إضافي', 'Extra reserve'], percent, 10, 0, 100),
      tank: field(
        ['السعة المتاحة للخزان الواحد', 'Usable volume per tank'],
        litres,
        1000,
        1,
        100_000,
      ),
    },
    calculate: ({ people, perPerson, days, reserve, tank }) => {
      const daily = people * perPerson;
      const volume = daily * days * (1 + reserve / 100);
      const count = wholeUnits(volume / tank);
      return [
        metric(['السعة المطلوبة مع الاحتياط', 'Required storage with reserve'], volume, litres),
        metric(['استهلاك الأسرة يوميًا', 'Daily household use'], daily, litres),
        metric(['عدد الخزانات', 'Tanks needed'], count, ['خزان', 'tanks'], 0),
        metric(['السعة المتاحة بعد التقريب', 'Total usable capacity'], count * tank, litres),
      ];
    },
  }),
  // Drip volume varies by tap. Use a timed sample: https://water.usgs.gov/edu/activity-drip.html
  define({
    slug: 'water-leak',
    group: 'care',
    service: 'plumbing',
    title: ['هدر المياه من التسرّب', 'Water lost to leaks'],
    description: [
      'قدّر كمية المياه المهدورة من صنبور يقطر خلال يوم و30 يومًا، واحسب تكلفتها حسب سعر المتر المكعب لديك.',
      'Measure water wasted by a dripping tap over one day and 30 days, and estimate the cost at your local rate per cubic metre.',
    ],
    method: [
      'نقسم الماء المتجمّع بالميليلتر على دقائق القياس، ثم نضربه بدقائق التسرّب اليومية ونحوّله إلى لترات. كل ألف لتر يساوي مترًا مكعبًا.',
      'Divide the collected millilitres by the timed minutes. Multiply by daily leaking minutes and convert to litres. Every 1,000 litres equals one cubic metre.',
    ],
    tip: [
      'استخدم وعاءً مدرّجًا لقياس ما يتجمّع من الصنبور خلال بضع دقائق. أدخل ساعات التسرّب الفعلية إذا انقطعت المياه. يتغيّر الهدر بتغيّر الضغط.',
      'Use a measuring cup to collect drips from the tap for a few minutes. Enter actual leaking hours if supply is intermittent. Pressure changes affect the result.',
    ],
    fields: {
      sample: field(['كمية المياه المتجمّعة', 'Collected water'], ['مل', 'mL'], 150, 0, 100_000),
      minutes: field(['مدة القياس', 'Measurement time'], ['دقيقة', 'min'], 10, 0.1, 1440),
      hoursPerDay: field(['مدة التسرّب يوميًا', 'Daily leak duration'], hours, 24, 0.01, 24),
      price: optionalPrice(['سعر المياه', 'Water rate'], ['ل.س/م³', 'SYP/m³'], 10_000_000),
    },
    calculate: ({ sample, minutes, hoursPerDay, price }) => {
      const daily = ((sample / minutes) * hoursPerDay * 60) / 1000;
      const month = daily * 30;
      return [
        metric(['الهدر خلال 30 يومًا', 'Loss in 30 days'], month, litres, 3),
        metric(['الهدر اليومي', 'Daily loss'], daily, litres, 3),
        ...cost(['تكلفة الهدر خلال 30 يومًا', 'Cost over 30 days'], month / 1000, price),
      ];
    },
  }),
  define({
    slug: 'cleaning',
    group: 'care',
    service: 'cleaning',
    title: ['وقت تنظيف المنزل وتكلفته', 'House cleaning time and cost'],
    description: [
      'خطّط لمدة زيارة التنظيف حسب مساحة المنزل وحجم الفريق، وأضف أعمالًا مثل النوافذ لتقدير ساعات العمل والأجور.',
      'Plan a cleaning visit using floor area and crew size. Include extra tasks like windows to estimate total labour and wages.',
    ],
    method: [
      'نقسم المساحة على ما ينظفه فرد واحد في الساعة، ونضيف وقت المهام الإضافية. نقسم ساعات العمل على عدد أفراد الفريق لحساب مدة الزيارة.',
      'Divide area by the hourly coverage of one cleaner and add the extra labour time. Divide total person-hours by crew size for the visit duration.',
    ],
    tip: [
      'اسأل الفريق عن معدل الإنجاز حسب الأثاث وحالة المنزل. نفترض توزيع المهام بالتساوي. الأجر يحسب لكل فرد، دون المواد والنقل أو الحد الأدنى للزيارة.',
      'Ask the crew about productivity for your furnishings and home condition. Work is split evenly. Labour cost excludes supplies, travel and minimum visit fees.',
    ],
    fields: {
      area: field(['المساحة المطلوب تنظيفها', 'Area to clean'], squareMetres, 100, 0.1, 10_000),
      pace: field(
        ['ما ينظفه الفرد في الساعة', 'Coverage per cleaner'],
        ['م²/ساعة', 'm²/h'],
        25,
        0.1,
        1000,
      ),
      extra: field(
        ['وقت إضافي لفرد واحد', 'Extra work for one person'],
        ['دقيقة', 'min'],
        60,
        0,
        10_000,
      ),
      team: field(['حجم الفريق', 'Crew size'], ['شخص', 'people'], 2, 1, 100, true),
      rate: optionalPrice(
        ['أجر الفرد بالساعة', 'Hourly rate per person'],
        ['ل.س/ساعة', 'SYP/h'],
        10_000_000,
      ),
    },
    calculate: ({ area, pace, extra, team, rate }) => {
      const labour = area / pace + extra / 60;
      return [
        metric(['مدة الزيارة', 'Visit duration'], labour / team, hours),
        metric(['إجمالي ساعات العمل', 'Total labour'], labour, ['ساعة عمل', 'person-hours']),
        ...cost(['أجور الفريق', 'Crew labour cost'], labour, rate),
      ];
    },
  }),
  define({
    slug: 'irrigation',
    group: 'care',
    service: 'gardening',
    title: ['مياه الري ومدة التشغيل', 'Garden irrigation and runtime'],
    description: [
      'احسب كمية مياه الري للحديقة ومدة تشغيل الشبكة في كل رية بناءً على المساحة والأمطار المفيدة ومعدل تدفق المياه.',
      'Estimate garden watering volume and runtime per session using planted area, effective rainfall and the watering system’s flow rate.',
    ],
    method: [
      'نطرح المطر المستفاد منه من الاحتياج الأسبوعي دون النزول عن صفر. كل مليمتر على متر مربع يعادل لترًا. نقسم على كفاءة الري وعدد الريّات ثم على التدفق لحساب الدقائق.',
      'Subtract effective rain from weekly need, with a minimum of zero. One millimetre over one square metre equals a litre. Divide by efficiency, sessions and then flow to get minutes.',
    ],
    tip: [
      'احسب كل منطقة ري على حدة. استخدم تدفّق جميع النقاط العاملة فيها معًا. اضبط الاحتياج بحسب نوع النباتات والتربة والفصل بمساعدة بستاني.',
      'Calculate each zone separately using the combined flow of its active emitters. Ask a gardener to set the water target for your plants, soil and season.',
    ],
    fields: {
      area: field(['مساحة الزراعة', 'Planted area'], squareMetres, 40, 0.1, 10_000),
      depth: field(['احتياج النباتات أسبوعيًا', 'Weekly water need'], ['مم', 'mm'], 25, 0, 500),
      rain: field(
        ['المطر المستفاد منه أسبوعيًا', 'Weekly effective rain'],
        ['مم', 'mm'],
        5,
        0,
        1000,
      ),
      efficiency: field(['كفاءة الري', 'Irrigation efficiency'], percent, 80, 1, 100),
      sessions: field(
        ['عدد الريّات أسبوعيًا', 'Sessions per week'],
        ['ريّة', 'sessions'],
        4,
        1,
        70,
        true,
      ),
      flow: field(
        ['التدفق الإجمالي للمنطقة', 'Total zone flow'],
        ['لتر/دقيقة', 'L/min'],
        10,
        0.01,
        5000,
      ),
    },
    validate: ({ area, depth, rain, efficiency, flow }) =>
      weeklyIrrigation(area, depth, rain, efficiency) / flow > 7 * 24 * 60
        ? {
            field: 'flow',
            message: [
              'يتجاوز وقت الري ساعات الأسبوع. راجع المساحة والتدفق الإجمالي ووحدات القياس.',
              'Watering would take longer than a week. Check the area, total flow and units.',
            ],
          }
        : null,
    calculate: ({ area, depth, rain, efficiency, sessions, flow }) => {
      const weekly = weeklyIrrigation(area, depth, rain, efficiency);
      const session = weekly / sessions;
      return [
        metric(['المياه في كل ريّة', 'Water per session'], session, litres),
        metric(['مدة الري في كل مرة', 'Runtime per session'], session / flow, ['دقيقة', 'min']),
        metric(['إجمالي مياه الري أسبوعيًا', 'Weekly irrigation volume'], weekly, litres),
      ];
    },
  }),
];

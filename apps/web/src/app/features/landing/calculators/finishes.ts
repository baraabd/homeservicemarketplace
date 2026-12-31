import { estimateTiles } from '../../provider-tools/tile-estimate';
import { define, field, metric, optionalPrice, type Text } from './model';

const metres: Text = ['م', 'm'];
const centimetres: Text = ['سم', 'cm'];
const areaUnit: Text = ['م²', 'm²'];
const percent: Text = ['٪', '%'];
const currency: Text = ['ل.س', 'SYP'];
const litres: Text = ['لتر', 'L'];

const waste = field(['هدر القص', 'Cutting allowance'], percent, 10, 0, 100, true);
const openings = field(['مساحة الأبواب والنوافذ', 'Door and window area'], areaUnit, 0, 0, 2_000);
const fabricWidth = field(
  ['عرض القماش المتاح للقص', 'Usable fabric width'],
  centimetres,
  140,
  10,
  600,
);
const price = (label: Text) => optionalPrice(label, currency, 100_000_000);
const fabricPrice = price(['سعر المتر الطولي', 'Price per linear metre']);
const cost = (label: Text, quantity: number, unitPrice: number) =>
  unitPrice > 0 ? [metric(label, quantity * unitPrice, currency)] : [];
const fabricCost = (length: number, unitPrice: number) =>
  cost(['تكلفة القماش', 'Fabric cost'], length, unitPrice);

const withAllowance = (value: number, allowance: number) => (value * (100 + allowance)) / 100;
const hundredths = (value: number) => Math.round(value * 100);

// Deduct openings in whole cm² so nearly equal areas do not introduce a phantom block.
function wallArea(length: number, height: number, openings: number) {
  return (hundredths(length) * hundredths(height) - hundredths(openings) * 100) / 10_000;
}

// Multiplying decimal dimensions can leave an exact pack boundary a few ulps off.
function snapBoundary(value: number) {
  const nearest = Math.round(value);
  return Math.abs(value - nearest) <= 8 * Number.EPSILON * value ? nearest : value;
}

const unitsNeeded = (amount: number, size: number) => Math.ceil(snapBoundary(amount / size));
const unitsThatFit = (space: number, size: number) => Math.floor(snapBoundary(space / size));

function stripLength(height: number, trim: number, repeat: number) {
  const cut = height + trim;
  return repeat ? unitsNeeded(cut, repeat) * repeat : cut;
}

export const finishes = [
  define({
    slug: 'paint',
    group: 'finishes',
    service: 'painting',
    title: ['كمية دهان الجدران', 'Wall paint quantity'],
    description: [
      'احسب لترات الدهان وعدد العبوات اللازمة لجدران الغرفة بعد خصم الأبواب والنوافذ، وقدّر التكلفة بسعر العبوة.',
      'Estimate litres, whole cans and paint cost for your room after deducting doors and windows.',
    ],
    method: [
      'اطرح مساحة الفتحات من مساحة الجدران واضرب الناتج بعدد الطبقات. اقسم على تغطية اللتر ثم قرّب عدد العبوات إلى الأعلى.',
      'Subtract openings from wall area, multiply by coats and divide by coverage per litre. Round up to whole cans.',
    ],
    tip: [
      'اجمع أطوال الجدران واضربها بارتفاع الغرفة. استخدم تغطية الطبقة الواحدة المكتوبة على العبوة واحسب دهان الأساس على حدة.',
      'Multiply the total wall length by room height. Use the single-coat coverage on the can and estimate primer separately.',
    ],
    fields: {
      area: field(['مساحة الجدران قبل الخصم', 'Gross wall area'], areaUnit, 50, 0.1, 2_000),
      openings,
      coats: field(['عدد الطبقات', 'Coats'], ['طبقة', 'coats'], 2, 1, 6, true),
      coverage: field(
        ['تغطية اللتر لطبقة واحدة', 'Single-coat coverage'],
        ['م²/لتر', 'm²/L'],
        10,
        0.1,
        100,
      ),
      canSize: field(['سعة العبوة', 'Can size'], litres, 4, 0.1, 100),
      canPrice: price(['سعر العبوة', 'Price per can']),
    },
    validate: ({ area, openings }) =>
      openings >= area
        ? {
            field: 'openings',
            message: [
              'يجب أن تقل مساحة الفتحات عن مساحة الجدران.',
              'Openings must be smaller than the wall area.',
            ],
          }
        : null,
    calculate: ({ area, openings, coats, coverage, canSize, canPrice }) => {
      const net = (hundredths(area) - hundredths(openings)) / 100;
      const paint = (net * coats) / coverage;
      const cans = unitsNeeded(paint, canSize);
      return [
        metric(['الدهان المطلوب', 'Paint required'], paint, litres, paint < 0.01 ? 4 : 2),
        metric(['العبوات للشراء', 'Cans to buy'], cans, ['عبوة', 'cans'], 0),
        metric(['صافي مساحة الجدران', 'Net wall area'], net, areaUnit),
        ...cost(['تكلفة العبوات', 'Cost of cans'], cans, canPrice),
      ];
    },
  }),
  define({
    slug: 'tiles',
    group: 'finishes',
    service: 'flooring',
    title: ['البلاط والسيراميك', 'Floor tiles and ceramics'],
    description: [
      'اعرف عدد البلاطات والعلب الكاملة لأرضيتك مع هدر القص، واحسب ثمن السيراميك من سعر العلبة.',
      'Find the number of tiles and full boxes for your floor, including cuts, and price the order by the box.',
    ],
    method: [
      'زد المساحة بنسبة الهدر ثم اقسمها على مساحة البلاطة بالمتر المربع. قرّب عدد البلاطات ثم عدد العلب إلى الأعلى.',
      'Add waste to the floor area, then divide by the tile area in square metres. Round up to full tiles, then full boxes.',
    ],
    tip: [
      'راجع عدد البلاطات المطبوع على العلبة. قد تتطلب الزوايا والتركيب القطري هدرًا أكبر، والنتيجة تستثني اللاصق وأجرة التركيب.',
      'Check the box count on the label. Corners and diagonal layouts may need extra cuts. Adhesive and labour are separate.',
    ],
    fields: {
      area: field(['مساحة الأرضية', 'Floor area'], areaUnit, 20, 0.01, 2_000),
      length: field(['طول البلاطة', 'Tile length'], centimetres, 60, 1, 1_000),
      width: field(['عرض البلاطة', 'Tile width'], centimetres, 60, 1, 1_000),
      waste,
      perBox: field(
        ['عدد البلاطات في العلبة', 'Tiles per box'],
        ['بلاطة', 'tiles'],
        4,
        1,
        10_000,
        true,
      ),
      boxPrice: price(['سعر العلبة', 'Price per box']),
    },
    calculate: ({ area, length, width, waste, perBox, boxPrice }) => {
      // Share the professional calculator's exact tile arithmetic, but price in SYP here.
      const { result } = estimateTiles({
        area: String(area),
        length: String(length),
        width: String(width),
        waste: String(waste),
        perBox: String(perBox),
        boxPrice: '',
      });
      if (!result) return [];
      return [
        metric(['العلب للشراء', 'Boxes to buy'], result.boxes, ['علبة', 'boxes'], 0),
        metric(['البلاطات مع الهدر', 'Tiles including waste'], result.tiles, ['بلاطة', 'tiles'], 0),
        metric(
          ['البلاطات في العلب المشتراة', 'Tiles purchased'],
          result.packedTiles,
          ['بلاطة', 'tiles'],
          0,
        ),
        ...cost(['تكلفة العلب', 'Cost of boxes'], result.boxes, boxPrice),
      ];
    },
  }),
  define({
    slug: 'wallpaper',
    group: 'finishes',
    service: 'painting',
    title: ['لفائف ورق الجدران', 'Wallpaper rolls'],
    description: [
      'قدّر عدد لفائف ورق الجدران بتقسيم الجدار إلى شرائح كاملة تراعي طول اللفة وتكرار النقشة.',
      'Estimate wallpaper rolls using full-height strips, allowing for roll length, trimming and pattern repeats.',
    ],
    method: [
      'أضف هامش القص إلى الارتفاع وقرّب طول الشريحة إلى مضاعف تكرار النقشة. احسب الشرائح الكاملة في كل لفة لتعرف عدد اللفائف.',
      'Add trim to wall height and round up to a whole pattern repeat. Divide the required strips by the full strips per roll and round up.',
    ],
    tip: [
      'قس عرض الجدار دون طرح الفتحات. اكتب صفرًا للورق السادة. الحساب للنقوش المتطابقة أفقيًا، وقد تحتاج النقشة المتزاحة إلى ورق إضافي.',
      'Measure across openings. Enter zero for plain paper. This assumes a straight match. A staggered pattern may require extra paper.',
    ],
    fields: {
      width: field(['عرض الجدار', 'Wall width'], centimetres, 400, 1, 10_000),
      height: field(['ارتفاع الجدار', 'Wall height'], centimetres, 270, 1, 1_000),
      rollWidth: field(['عرض اللفة', 'Roll width'], centimetres, 53, 1, 500),
      rollLength: field(['طول اللفة', 'Roll length'], metres, 10.05, 0.1, 200),
      trim: field(
        ['مجموع هامش القص أعلى وأسفل', 'Total top and bottom trim'],
        centimetres,
        10,
        0,
        100,
      ),
      repeat: field(['تكرار النقشة عموديًا', 'Vertical pattern repeat'], centimetres, 0, 0, 300),
      rollPrice: price(['سعر اللفة', 'Price per roll']),
    },
    validate: ({ height, trim, repeat, rollLength }) =>
      unitsThatFit(rollLength * 100, stripLength(height, trim, repeat)) < 1
        ? {
            field: 'rollLength',
            message: [
              'اللفة أقصر من شريحة كاملة بعد حساب القص والنقشة.',
              'The roll is too short for one full strip with trim and pattern matching.',
            ],
          }
        : null,
    calculate: ({ width, height, rollWidth, rollLength, trim, repeat, rollPrice }) => {
      const strips = unitsNeeded(width, rollWidth);
      const perRoll = unitsThatFit(rollLength * 100, stripLength(height, trim, repeat));
      const rolls = unitsNeeded(strips, perRoll);
      return [
        metric(['اللفائف للشراء', 'Rolls to buy'], rolls, ['لفة', 'rolls'], 0),
        metric(['الشرائح المطلوبة', 'Strips required'], strips, ['شريحة', 'strips'], 0),
        metric(['شرائح كاملة من كل لفة', 'Full strips per roll'], perRoll, ['شريحة', 'strips'], 0),
        ...cost(['تكلفة اللفائف', 'Cost of rolls'], rolls, rollPrice),
      ];
    },
  }),
  define({
    slug: 'drywall',
    group: 'finishes',
    service: 'painting',
    title: ['ألواح الجبس بورد', 'Drywall sheets'],
    description: [
      'قدّر عدد ألواح الجبس بورد اللازمة لسقف أو قاطع داخلي من مساحة التغطية ومقاس اللوح وعدد الطبقات.',
      'Calculate full drywall sheets for a ceiling or partition from the coverage area, board size and number of layers.',
    ],
    method: [
      'اضرب مساحة الوجه الواحد بمجموع الطبقات على كل الوجوه وأضف هدر القص، ثم اقسم على مساحة اللوح وقرّب إلى لوح كامل.',
      'Multiply one face by the total layers across all faces, add cutting waste and divide by sheet area. Round up to whole sheets.',
    ],
    tip: [
      'إذا كان للقاطع وجهان ولكل وجه طبقة واحدة فأدخل طبقتين. تحقّق من مخطط القص وسعّر الهيكل والبراغي والمعجون على حدة.',
      'For a partition with one layer on each side, enter two layers. Check the cutting plan and price framing, screws and joint compound separately.',
    ],
    fields: {
      area: field(['مساحة وجه واحد', 'Area of one face'], areaUnit, 20, 0.1, 2_000),
      layers: field(
        ['مجموع الطبقات لكل الوجوه', 'Total layers across all faces'],
        ['طبقة', 'layers'],
        1,
        1,
        8,
        true,
      ),
      length: field(['طول اللوح', 'Sheet length'], centimetres, 240, 10, 600),
      width: field(['عرض اللوح', 'Sheet width'], centimetres, 120, 10, 300),
      waste,
      sheetPrice: price(['سعر اللوح', 'Price per sheet']),
    },
    calculate: ({ area, layers, length, width, waste, sheetPrice }) => {
      const requiredArea = withAllowance(area * layers, waste);
      const sheetArea = (length * width) / 10_000;
      const sheets = unitsNeeded(requiredArea, sheetArea);
      return [
        metric(['ألواح للشراء', 'Sheets to buy'], sheets, ['لوح', 'sheets'], 0),
        metric(['المساحة مع الهدر', 'Area including waste'], requiredArea, areaUnit),
        metric(['مساحة اللوح', 'Area per sheet'], sheetArea, areaUnit),
        ...cost(['تكلفة الألواح', 'Sheet cost'], sheets, sheetPrice),
      ];
    },
  }),
  define({
    slug: 'renovation',
    group: 'finishes',
    service: 'fit-out',
    title: ['ميزانية ترميم المنزل وإكسائه', 'Home renovation budget'],
    description: [
      'حوّل أسعار المواد وأجور الإكساء للمتر المربع إلى ميزانية لترميم شقتك تشمل المصاريف الثابتة واحتياطي المفاجآت.',
      'Turn material and labour rates per square metre into a renovation budget with fixed expenses and a contingency allowance.',
    ],
    method: [
      'اضرب كل سعر للمتر بمساحة العمل واجمع كلفة المواد والأجور والمصاريف الثابتة. احسب الاحتياطي على هذا المجموع مرة واحدة.',
      'Multiply each rate by the work area. Add materials, labour and fixed expenses, then apply the contingency once to that subtotal.',
    ],
    tip: [
      'الأسعار أمثلة للحساب فقط. استبدلها بعرض المهني وتحقّق إن كان يشمل النقل ورفع الأنقاض قبل إضافتهما إلى المصاريف الثابتة.',
      'Replace the sample rates with your quote. Check whether it includes deliveries and debris removal before adding these as fixed costs.',
    ],
    fields: {
      area: field(['مساحة العمل', 'Work area'], areaUnit, 80, 0.1, 10_000),
      materials: field(
        ['سعر المواد للمتر المربع', 'Materials per square metre'],
        currency,
        1_000,
        0,
        100_000_000,
      ),
      labour: field(
        ['أجرة المتر المربع', 'Labour per square metre'],
        currency,
        500,
        0,
        100_000_000,
      ),
      extras: field(['مصاريف ثابتة إضافية', 'Extra fixed expenses'], currency, 0, 0, 1_000_000_000),
      contingency: field(['احتياطي الميزانية', 'Contingency'], percent, 10, 0, 100),
    },
    validate: ({ materials, labour, extras }) =>
      materials + labour + extras === 0
        ? {
            field: 'materials',
            message: ['أدخل قيمة لبند تكلفة واحد على الأقل.', 'Enter at least one cost.'],
          }
        : null,
    calculate: ({ area, materials, labour, extras, contingency }) => {
      const subtotal = area * (materials + labour) + extras;
      const reserve = (subtotal * contingency) / 100;
      return [
        metric(
          ['الميزانية مع الاحتياطي', 'Budget including contingency'],
          subtotal + reserve,
          currency,
        ),
        metric(['تكلفة المواد', 'Materials'], area * materials, currency),
        metric(['أجور العمل', 'Labour'], area * labour, currency),
        metric(['مبلغ الاحتياطي', 'Contingency amount'], reserve, currency),
      ];
    },
  }),
  define({
    slug: 'masonry',
    group: 'finishes',
    service: 'masonry',
    title: ['عدد البلوك لبناء جدار', 'Wall block count'],
    description: [
      'احسب عدد البلوكات لجدار بطبقة واحدة بعد خصم الأبواب والنوافذ، مع مخصص للكسر والقص وتكلفة القطع.',
      'Estimate blocks for a single-leaf wall, subtract openings and allow for breakage and cuts before pricing the order.',
    ],
    method: [
      'اطرح الفتحات من حاصل ضرب طول الجدار بارتفاعه، وأضف الهدر. اقسم على مساحة وجه البلوكة مع فاصل المونة وقرّب للأعلى.',
      'Subtract openings from wall length times height and add waste. Divide by the block face area including its mortar joint and round up.',
    ],
    tip: [
      'استخدم الأبعاد الاسمية التي تشمل فاصل المونة مرة واحدة. اطلب من البنّاء تأكيد المقاس والكميات. التقدير لا يشمل المونة أو الأعمدة.',
      'Use nominal dimensions that count the joint only once. Confirm quantities with the mason. Mortar and columns are excluded.',
    ],
    fields: {
      length: field(['طول الجدار', 'Wall length'], metres, 5, 0.1, 200),
      height: field(['ارتفاع الجدار', 'Wall height'], metres, 3, 0.1, 20),
      openings,
      blockLength: field(
        ['طول البلوكة مع الفاصل', 'Block length with joint'],
        centimetres,
        40,
        5,
        200,
      ),
      blockHeight: field(
        ['ارتفاع البلوكة مع الفاصل', 'Block height with joint'],
        centimetres,
        20,
        5,
        100,
      ),
      waste: field(['هدر الكسر والقص', 'Breakage and cuts'], percent, 5, 0, 100, true),
      blockPrice: price(['سعر البلوكة', 'Price per block']),
    },
    validate: ({ length, height, openings }) =>
      wallArea(length, height, openings) <= 0
        ? {
            field: 'openings',
            message: [
              'مساحة الفتحات يجب أن تقل عن مساحة الجدار.',
              'Openings must be smaller than the wall.',
            ],
          }
        : null,
    calculate: ({ length, height, openings, blockLength, blockHeight, waste, blockPrice }) => {
      const net = wallArea(length, height, openings);
      const blockArea = (blockLength * blockHeight) / 10_000;
      const blocks = unitsNeeded(withAllowance(net, waste), blockArea);
      return [
        metric(['البلوك المطلوب', 'Blocks to buy'], blocks, ['بلوكة', 'blocks'], 0),
        metric(['صافي مساحة الجدار', 'Net wall area'], net, areaUnit, 4),
        metric(
          ['البلوك قبل الهدر', 'Blocks before waste'],
          unitsNeeded(net, blockArea),
          ['بلوكة', 'blocks'],
          0,
        ),
        ...cost(['تكلفة البلوك', 'Block cost'], blocks, blockPrice),
      ];
    },
  }),
  define({
    slug: 'parquet',
    group: 'furnishing',
    service: 'flooring',
    title: ['علب الباركيه واللامينيت', 'Parquet and laminate packs'],
    description: [
      'حوّل مساحة الأرضية إلى عدد علب باركيه أو لامينيت، وتعرّف على المساحة التي ستشتريها بعد احتساب القص والتقريب.',
      'Convert the floor area into whole parquet or laminate packs and see how much flooring you will buy after cuts and rounding.',
    ],
    method: [
      'أضف نسبة الهدر إلى المساحة واقسم على تغطية العلبة. قرّب العدد إلى الأعلى ثم اضربه بتغطية العلبة لمعرفة المساحة المشتراة.',
      'Add cutting waste to the floor area and divide by pack coverage. Round up and multiply by the coverage to find the area purchased.',
    ],
    tip: [
      'استخدم مساحة التغطية المطبوعة على العلبة. تحقّق من الهدر مع المهني عند التركيب بنقشة متعرّجة وسعّر الوزرات والبطانة منفصلتين.',
      'Read the coverage printed on the pack. Confirm the allowance for herringbone layouts with your installer. Price skirting and underlay separately.',
    ],
    fields: {
      area: field(['صافي مساحة الأرضية', 'Net floor area'], areaUnit, 30, 0.1, 2_000),
      packArea: field(['تغطية العلبة الواحدة', 'Coverage per pack'], areaUnit, 2.2, 0.01, 100),
      waste,
      packPrice: price(['سعر العلبة', 'Price per pack']),
    },
    calculate: ({ area, packArea, waste, packPrice }) => {
      const requiredArea = withAllowance(area, waste);
      const packs = unitsNeeded(requiredArea, packArea);
      return [
        metric(['علب الباركيه للشراء', 'Packs to buy'], packs, ['علبة', 'packs'], 0),
        metric(['المساحة مع الهدر', 'Area including waste'], requiredArea, areaUnit),
        metric(['مساحة العلب المشتراة', 'Area purchased'], packs * packArea, areaUnit),
        ...cost(['تكلفة الباركيه', 'Flooring cost'], packs, packPrice),
      ];
    },
  }),
  define({
    slug: 'glass',
    group: 'furnishing',
    service: 'glass',
    title: ['مساحة الزجاج والبلور', 'Glass panel area'],
    description: [
      'احسب مساحة ألواح الزجاج المتطابقة وطول حوافها للنوافذ أو المرايا، وقدّر ثمن الألواح بسعر المتر المربع.',
      'Estimate the area, edge length and material price of matching rectangular glass panels for windows or mirrors.',
    ],
    method: [
      'اضرب طول اللوح بعرضه واقسم على عشرة آلاف للتحويل من سم² إلى م². اضرب مساحة اللوح ومحيطه بعدد الألواح.',
      'Multiply panel length and width and divide by 10,000 for square metres. Multiply the area and perimeter by the panel count.',
    ],
    tip: [
      'احسب كل مقاس على حدة. اطلب من فني الزجاج تأكيد القياسات قبل القص واسأله عن تكلفة صقل الحواف والتركيب والحد الأدنى للفوترة.',
      'Enter each size separately. Ask the glazier to verify measurements before cutting and confirm edge finishing, fitting and minimum charges.',
    ],
    fields: {
      width: field(['عرض اللوح', 'Panel width'], centimetres, 80, 5, 600),
      height: field(['ارتفاع اللوح', 'Panel height'], centimetres, 120, 5, 600),
      count: field(
        ['عدد الألواح المتطابقة', 'Matching panels'],
        ['لوح', 'panels'],
        2,
        1,
        1_000,
        true,
      ),
      areaPrice: price(['سعر المتر المربع', 'Price per square metre']),
    },
    calculate: ({ width, height, count, areaPrice }) => {
      const panel = (width * height) / 10_000;
      const total = panel * count;
      return [
        metric(['المساحة الإجمالية', 'Total glass area'], total, areaUnit, 4),
        metric(['مساحة اللوح الواحد', 'Area per panel'], panel, areaUnit, 4),
        metric(
          ['مجموع أطوال الحواف', 'Total edge length'],
          (2 * (width + height) * count) / 100,
          metres,
        ),
        ...cost(['ثمن الزجاج', 'Glass cost'], total, areaPrice),
      ];
    },
  }),
  define({
    slug: 'upholstery',
    group: 'furnishing',
    service: 'upholstery',
    title: ['قماش تنجيد الكراسي', 'Chair upholstery fabric'],
    description: [
      'احسب أمتار قماش التنجيد لمقاعد كراسٍ مستطيلة ومتطابقة بناءً على عرض القماش وهامش اللف والتثبيت.',
      'Estimate linear metres of fabric for matching rectangular chair seats based on fabric width and the allowance to wrap each edge.',
    ],
    method: [
      'أضف هامش اللف مرتين إلى كل بُعد. احسب عدد القطع الكاملة التي تتسع في عرض القماش ثم اضرب عدد الصفوف بعمق القطعة مع الهامش.',
      'Add the wrap allowance twice to each dimension. Fit whole pieces across the roll, then multiply the required rows by the cut depth.',
    ],
    tip: [
      'احسب في الهامش سماكة الإسفنج ومسافة التثبيت أسفل المقعد. تفترض الحاسبة اتجاه قص واحدًا ولا تشمل الظهر أو مطابقة النقشة.',
      'Allow for foam depth and fastening beneath the seat. The layout uses one fabric direction and excludes backrests and pattern matching.',
    ],
    fields: {
      width: field(['عرض المقعد', 'Seat width'], centimetres, 45, 5, 300),
      depth: field(['عمق المقعد', 'Seat depth'], centimetres, 45, 5, 300),
      wrap: field(['هامش اللف لكل طرف', 'Wrap on each edge'], centimetres, 10, 0, 100),
      fabricWidth,
      seats: field(['عدد المقاعد', 'Seat count'], ['مقعد', 'seats'], 6, 1, 1_000, true),
      fabricPrice,
    },
    validate: ({ width, wrap, fabricWidth }) =>
      unitsThatFit(fabricWidth, width + 2 * wrap) === 0
        ? {
            field: 'fabricWidth',
            message: [
              'عرض القماش لا يكفي لقطعة واحدة مع هامش اللف.',
              'The fabric is too narrow for one seat with the wrap allowance.',
            ],
          }
        : null,
    calculate: ({ width, depth, wrap, fabricWidth, seats, fabricPrice }) => {
      const perRow = unitsThatFit(fabricWidth, width + 2 * wrap);
      const rows = unitsNeeded(seats, perRow);
      const length = (rows * (depth + 2 * wrap)) / 100;
      return [
        metric(['طول قماش التنجيد', 'Fabric length'], length, metres),
        metric(['قطع في عرض القماش', 'Pieces across the roll'], perRow, ['قطعة', 'pieces'], 0),
        metric(['صفوف القص', 'Rows to cut'], rows, ['صف', 'rows'], 0),
        ...fabricCost(length, fabricPrice),
      ];
    },
  }),
  define({
    slug: 'curtains',
    group: 'furnishing',
    service: 'upholstery',
    title: ['قماش الستائر والبرادي', 'Curtain fabric'],
    description: [
      'قدّر أمتار قماش الستائر من عرض السكة وطول الستارة وكثافة الكسرات، مع حساب الثنيات العلوية والسفلية.',
      'Estimate curtain fabric from track width, finished drop and fullness, including the heading and bottom hem.',
    ],
    method: [
      'اضرب عرض السكة بمعامل الكسرات واقسم على عرض القماش المتاح. قرّب عدد الشرائح للأعلى واضربه بطول الستارة مع الثنيات.',
      'Multiply track width by fullness and divide by usable fabric width. Round up to full drops and multiply by the drop length including hems.',
    ],
    tip: [
      'معامل ٢ يعني قماشًا بعرض ضعف السكة. اطرح بدل الخياطة الجانبية من عرض القماش. احسب كل ستارة منفصلة إذا أردت قطعتين متماثلتين.',
      'A fullness of 2 uses twice the track width. Deduct side seams from fabric width. For two equal curtains, calculate each half separately.',
    ],
    fields: {
      track: field(
        ['عرض السكة المراد تغطيته', 'Track width to cover'],
        centimetres,
        240,
        10,
        5_000,
      ),
      drop: field(['طول الستارة بعد الخياطة', 'Finished drop'], centimetres, 250, 10, 1_000),
      fullness: field(['معامل الكسرات', 'Fullness factor'], ['×', '×'], 2, 1, 5),
      fabricWidth,
      hems: field(
        ['مجموع الثنيات أعلى وأسفل', 'Total heading and hem allowance'],
        centimetres,
        30,
        0,
        200,
      ),
      fabricPrice,
    },
    calculate: ({ track, drop, fullness, fabricWidth, hems, fabricPrice }) => {
      const strips = unitsNeeded(track * fullness, fabricWidth);
      const cut = drop + hems;
      const length = (strips * cut) / 100;
      return [
        metric(['طول القماش المطلوب', 'Fabric length'], length, metres),
        metric(['شرائح القماش', 'Full fabric widths'], strips, ['شريحة', 'drops'], 0),
        metric(['طول الشريحة قبل الخياطة', 'Cut length per drop'], cut, centimetres),
        ...fabricCost(length, fabricPrice),
      ];
    },
  }),
];

-- Explicit, one-time release operation for the empty Aleppo geography catalog.
-- Run only after V1.1 migration + application verification. Do not run during builds.
-- Sources and editorial scope are documented in docs/neighborhoods.md.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '20s';
DO $pilot$
DECLARE
    city text := 'geonames-170063';
    district text := 'bamrak-aleppo-city';
    place record;
    neighborhood_id text;
    slugs text[] := ARRAY['hamdaniya','new-aleppo','al-furqan','al-jamiliya','salah-al-din'];
BEGIN
    PERFORM 1 FROM "City" WHERE id=city AND "countryCode"='SY' AND "cityKey"='aleppo' AND "isActive" FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Active Syrian city record required'; END IF;
    IF EXISTS (SELECT 1 FROM "District" WHERE "cityId"=city)
       OR EXISTS (SELECT 1 FROM "PlatformSetting" WHERE key='neighborhood-seo.aleppo') THEN
        RAISE EXCEPTION 'Existing geography or rollout. Reconcile manually without overwriting.';
    END IF;

    -- This is a catalog grouping within Aleppo, not a boundary or a provider radius.
    INSERT INTO "District" (id,"cityId","districtKey","labelAr","labelEn","updatedAt")
    VALUES (district,city,'aleppo city','مدينة حلب','Aleppo City',CURRENT_TIMESTAMP);

    FOR place IN SELECT * FROM (VALUES
      ('hamdaniya','الحمدانية','Hamdaniya','نقل وتركيب المكيّف في الحمدانية بحلب',
       'كيف تطلب نقل مكيّف بين شقّتين في الحمدانية وتقارن تكلفة الفك والنقل والتركيب قبل تحديد الموعد؟',
       'عند نقل مكيّف بين مشروعين سكنيين في الحمدانية، ابدأ بسؤال المهني إن كان عرضه يشمل زيارة الموقعين. اذكر عدد الأجهزة والطابق في كل طرف، وهل يمكن استخدام المصعد. احتفظ برقم البناء والمدخل لحقل الموقع الخاص.' || E'\n\n' ||
       'اطلب فصل تكلفة الفك والتغليف عن النقل والتركيب. حدّد مع المهني من يؤمّن الحوامل وما إذا كان طول التمديدات سيُقاس في المعاينة. إذا كان موعد تسليم الشقة القديمة مختلفًا عن موعد استلام الجديدة، اتفقا على مكان حفظ الجهاز ومن يتحمّل تكلفة الزيارة الثانية.',
       'يمكنك طلب الخدمة في الحمدانية حتى قبل تأكيد التغطية. انتظر عرضًا يوضح مواعيد الفك والتركيب قبل ترتيب النقل.'),
      ('new-aleppo','حلب الجديدة','New Aleppo','تجهيز شقّة للسكن في حلب الجديدة',
       'رتّب أعمال الدهان والتنظيف والتجهيز في حلب الجديدة، وحدّد ما يشمله عرض كل مهني قبل وصول الأثاث.',
       'إذا كنت تنتقل إلى حلب الجديدة، حدّد في طلبك إن كانت الشقة خالية أم سيبقى فيها أثاث أثناء العمل. اذكر عدد الغرف التي تحتاج إلى دهان، وافصل الجدران عن الأسقف والأبواب. يساعد ذلك على توضيح الفرق بين عرض محسوب بالغرفة وآخر محسوب بالمتر.' || E'\n\n' ||
       'نسّق موعد انتهاء الدهان قبل حجز تنظيف ما بعد الصيانة. اتفق على من يحمي الأرضيات وينقل الأثاث الخفيف ويجمع بقايا المواد. اطلب تحديد يوم تسليم كل غرفة إذا كان وصول الأثاث سيتم على دفعات.',
       'أرسل تفاصيل التجهيز في حلب الجديدة. لا تثبّت موعد نقل الأثاث حتى يتفق الطرفان على موعد إنجاز العمل.'),
      ('al-furqan','الفرقان','Al Furqan','صيانة منزل أو مكتب في الفرقان بحلب',
       'حدّد نوع المكان وساعات الدخول ومدة توقف العمل عند طلب صيانة منزل أو مكتب في حي الفرقان.',
       'لتنسيق زيارة صيانة في الفرقان، وضّح إن كان المكان شقة سكنية أو مكتبًا يستقبل زوّارًا. عند طلب صيانة مكيّف، اذكر عدد الغرف المتأثرة وهل المشكلة في جهاز واحد أم أكثر. إذا كان وقت الدخول محدودًا، اقترح فترتين بدل الاكتفاء بعبارة «بعد الدوام».' || E'\n\n' ||
       'اسأل إن كان الكشف والإصلاح ممكنين في الزيارة نفسها، وكيف تُحسب العودة عند الحاجة إلى قطعة غير متوفرة. احذف أسماء العملاء وأي أوراق أو لوحات تعريف من صور المكان المرفقة، واذكر للمهني إن كان العمل يحتاج إلى تنسيق مسبق مع إدارة المبنى.',
       'استقبال طلبات الفرقان مفتوح. يتحدد موعد الزيارة بعد أن يؤكد المهني إمكان الوصول ضمن الفترة المطلوبة.'),
      ('al-jamiliya','الجميلية','Al Jamiliya','تنسيق نقل الأثاث وأعمال النجارة في الجميلية بحلب',
       'حضّر قائمة قطع الأثاث التي تحتاج إلى فك أو تعديل في الجميلية، واتفق على التحميل وإعادة التركيب وتكلفة كل مرحلة.',
       'قبل طلب نجّار لفكّ خزانة أو نقل مكتب في الجميلية، اكتب عدد القطع الكبيرة وأبعادها التقريبية. وضّح إن كان مكان التحميل مختلفًا عن مدخل البناء، وهل توجد درجات بين الشارع والمصعد. يكفي وصف مسار النقل دون نشر عنوان المنزل.' || E'\n\n' ||
       'حدّد ما سيُعاد تركيبه في المكان الجديد، وما يحتاج إلى تعديل في القياس. اطلب من المهني تسعير التغليف وحمل القطع والنقل بشكل منفصل، واتفقا على حفظ المفصلات والبراغي الخاصة بكل قطعة في كيس مستقل حتى يسهل تجميعها.',
       'يمكن إرسال طلبك في الجميلية. أكّد مع المهني إمكانية التحميل وموعد إعادة التركيب قبل حجز وسيلة النقل.'),
      ('salah-al-din','صلاح الدين','Salah Al Din','طلب صيانة المياه في حي صلاح الدين بحلب',
       'وضّح نطاق مشكلة المياه في منزلك بحي صلاح الدين، واعرف متى تحتاج المعاينة إلى تنسيق مع سكان البناء.',
       'عند وصف ضعف وصول المياه في صلاح الدين، اذكر إن كان في نقطة واحدة أو يشمل المطبخ والحمّام معًا، وهل يتكرر في أوقات محددة. إذا لاحظ الجيران المشكلة نفسها، اذكر أنها تمتد إلى أكثر من شقة دون إضافة أسمائهم أو أرقام هواتفهم.' || E'\n\n' ||
       'حدّد ما إذا كان المطلوب كشفًا داخل الشقة أم معاينة جزء مشترك من البناء. في الحالة الثانية، اتفق أولًا مع المسؤول عن إتاحة المكان. اسأل عن أجرة المعاينة وعن طريقة احتساب القطع إن تقرّر الإصلاح بعد الكشف.',
       'طلبات صيانة المنازل متاحة في صلاح الدين. لا يعني إرسال طلبك تأكيد زيارة أو تحديد كلفة قبل تلقّي عرض.')
    ) AS pilot(slug,ar,en,title,summary,body,message)
    LOOP
        neighborhood_id := 'bamrak-aleppo-' || place.slug;
        INSERT INTO "Neighborhood" (id,"districtId","neighborhoodKey","labelAr","labelEn","updatedAt")
        VALUES (neighborhood_id,district,lower(place.en),place.ar,place.en,CURRENT_TIMESTAMP);
        INSERT INTO "NeighborhoodSeoRoute" ("cityId","neighborhoodSlug","neighborhoodId")
        VALUES (city,place.slug,neighborhood_id);
        INSERT INTO "NeighborhoodSeoPage" (id,"neighborhoodId","titleAr","descriptionAr","contentAr",
            "requestMessageAr","adjacentSlugs","isPublished","acceptsRequests","publishedAt")
        VALUES ('pilot-' || place.slug,neighborhood_id,place.title,place.summary,place.body,place.message,
            array_remove(slugs,place.slug),true,true,CURRENT_TIMESTAMP);
    END LOOP;
    INSERT INTO "PlatformSetting" (key,value,"updatedAt")
    VALUES ('neighborhood-seo.aleppo','true'::jsonb,CURRENT_TIMESTAMP);
END;
$pilot$;
COMMIT;

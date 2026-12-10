-- Expand an initialized marketplace catalog without reseeding users/providers.
-- Empty databases retain the explicit catalog:init/development seed workflow.
-- Existing IDs, custom labels, icons, ordering, parents and retirement state survive.
DO $$
DECLARE
  entry RECORD;
  inserted_id TEXT;
  target_parent TEXT;
BEGIN
  LOCK TABLE "ServiceCategory" IN SHARE ROW EXCLUSIVE MODE;
  IF NOT EXISTS (
    SELECT 1 FROM "ServiceCategory"
    WHERE slug IN ('plumbing', 'electrical', 'ac-repair', 'cleaning', 'carpentry', 'painting')
  ) THEN
    RETURN;
  END IF;

  FOR entry IN
    SELECT * FROM (VALUES
      ('home-maintenance', 'Home maintenance', 'الصيانة المنزلية', '🛠️', 0, false, NULL),
      ('home-care', 'Home care', 'العناية بالمنزل', '🏠', 1, false, NULL),
      ('interior-finishes', 'Interior finishes', 'التشطيبات الداخلية', '🖌️', 2, false, NULL),
      ('plumbing', 'Plumbing and sanitary installations', 'التمديدات الصحية', '🔧', 0, true, 'home-maintenance'),
      ('electrical', 'Electrical', 'الكهرباء', '⚡', 1, true, 'home-maintenance'),
      ('ac-repair', 'Refrigeration and air conditioning', 'البرادات والمكيفات', '❄️', 2, true, 'home-maintenance'),
      ('cleaning', 'Home and commercial cleaning', 'تنظيف المنازل والمحلات', '✨', 3, true, 'home-care'),
      ('carpentry', 'Carpentry', 'النجارة', '🔨', 4, true, 'interior-finishes'),
      ('painting', 'Painting, decor and ceilings', 'الدهان والديكور والأسقف', '🎨', 5, true, 'interior-finishes'),
      ('solar-energy', 'Solar energy', 'الطاقة الشمسية', '☀️', 6, true, 'home-maintenance'),
      ('upholstery', 'Upholstery and furniture repair', 'التنجيد وإصلاح الأثاث', '🛋️', 7, true, 'interior-finishes'),
      ('masonry', 'Building and masonry', 'البناء', '🧱', 8, true, 'interior-finishes'),
      ('fit-out', 'Finishing and contracting', 'الإكساء والتعهدات', '🏗️', 9, true, 'interior-finishes'),
      ('appliance-repair', 'Home appliances', 'الأجهزة المنزلية', '🧺', 10, true, 'home-maintenance'),
      ('heaters', 'Heaters', 'المدافئ', '♨️', 11, true, 'home-maintenance'),
      ('electronics-medical', 'Electronics and medical equipment', 'الإلكترونيات والأجهزة الطبية', '🔌', 12, true, 'home-maintenance'),
      ('smart-home', 'Technical systems and smart home', 'الأنظمة التقنية والمنزل الذكي', '📡', 13, true, 'home-maintenance'),
      ('flooring', 'Flooring', 'الأرضيات', '◻️', 14, true, 'interior-finishes'),
      ('tile-polishing', 'Tile grinding and polishing', 'جلي وتلميع البلاط', '💎', 15, true, 'home-care'),
      ('elevators', 'Elevators', 'المصاعد', '🛗', 16, true, 'home-maintenance'),
      ('metalwork', 'Metalwork and steel fabrication', 'الحدادة والأعمال المعدنية', '⚒️', 17, true, 'interior-finishes'),
      ('glass', 'Glass and crystal', 'الزجاج والبلور', '🪟', 18, true, 'interior-finishes'),
      ('aluminium', 'Aluminium', 'الألمنيوم', '▣', 19, true, 'interior-finishes'),
      ('satellite', 'Satellite dishes and receivers', 'الصحون واللاقطات', '📺', 20, true, 'home-maintenance'),
      ('gardening', 'Gardening and landscaping', 'البستنة وتنسيق الحدائق', '🌿', 21, true, 'home-care'),
      ('services-other', 'Other specialist services', 'خدمات أخرى', '🛠️', 22, true, 'home-maintenance'),
      ('general', 'General request', 'طلب عام', '🏠', 23, true, 'home-care')
    ) AS catalog(slug, label_en, label_ar, icon, sort_order, is_leaf, parent_slug)
  LOOP
    target_parent := NULL;
    IF entry.parent_slug IS NOT NULL THEN
      SELECT id INTO target_parent FROM "ServiceCategory"
      WHERE slug = entry.parent_slug AND "isLeaf" = false;
    END IF;
    inserted_id := NULL;
    INSERT INTO "ServiceCategory" (
      id, slug, "labelEn", "labelAr", icon, "sortOrder", "isLeaf", "parentId", "isActive", "createdAt", "updatedAt"
    ) VALUES (
      'c' || substr(md5('hsm:catalog:20261207:' || entry.slug), 1, 24),
      entry.slug, entry.label_en, entry.label_ar, entry.icon, entry.sort_order,
      entry.is_leaf, target_parent, true, NOW(), NOW()
    ) ON CONFLICT (slug) DO NOTHING RETURNING id INTO inserted_id;
    IF inserted_id IS NOT NULL THEN
      INSERT INTO "AuditEvent" (id, type, metadata, "createdAt")
      VALUES (
        'c' || substr(md5('hsm:catalog-created:20261207:' || inserted_id), 1, 24),
        'ADMIN_CATEGORY_CREATED',
        jsonb_build_object('actorSystem', 'migration:20261207114000_expand_service_catalog',
          'categoryId', inserted_id, 'slug', entry.slug, 'parentId', target_parent, 'isLeaf', entry.is_leaf),
        NOW()
      ) ON CONFLICT (id) DO NOTHING;
    END IF;
  END LOOP;

  FOR entry IN
    SELECT * FROM (VALUES
      ('plumbing', 'Plumbing', 'سباكة', 'Plumbing and sanitary installations', 'التمديدات الصحية'),
      ('electrical', 'Electrical', 'كهرباء', 'Electrical', 'الكهرباء'),
      ('ac-repair', 'AC Repair', 'صيانة تكييف', 'Refrigeration and air conditioning', 'البرادات والمكيفات'),
      ('cleaning', 'Cleaning', 'تنظيف', 'Home and commercial cleaning', 'تنظيف المنازل والمحلات'),
      ('carpentry', 'Carpentry', 'نجارة', 'Carpentry', 'النجارة'),
      ('painting', 'Painting', 'دهانات', 'Painting, decor and ceilings', 'الدهان والديكور والأسقف')
    ) AS labels(slug, old_en, old_ar, new_en, new_ar)
  LOOP
    inserted_id := NULL;
    UPDATE "ServiceCategory"
    SET "labelEn" = entry.new_en, "labelAr" = entry.new_ar, "updatedAt" = NOW()
    WHERE slug = entry.slug AND "labelEn" = entry.old_en AND "labelAr" = entry.old_ar
      AND "isActive" = true AND "deletedAt" IS NULL AND "isLeaf" = true
    RETURNING id INTO inserted_id;
    IF inserted_id IS NOT NULL THEN
      INSERT INTO "AuditEvent" (id, type, metadata, "createdAt")
      VALUES (
        'c' || substr(md5('hsm:catalog-labels:20261207:' || inserted_id), 1, 24),
        'ADMIN_CATEGORY_UPDATED',
        jsonb_build_object('actorSystem', 'migration:20261207114000_expand_service_catalog',
          'categoryId', inserted_id, 'slug', entry.slug,
          'before', jsonb_build_object('labelEn', entry.old_en, 'labelAr', entry.old_ar),
          'after', jsonb_build_object('labelEn', entry.new_en, 'labelAr', entry.new_ar)),
        NOW()
      ) ON CONFLICT (id) DO NOTHING;
    END IF;
  END LOOP;
END $$;

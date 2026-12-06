"""Cross-domain browser smoke tests. Requires Playwright and Chromium.
Run: python tests/test_daily_forms.py
Firestore is simulated; this does not test live permissions or phone input.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import re
root=Path(__file__).resolve().parents[1]
html=(root/'index.html').read_text()
for name in (
             'activity-math.js','calorie-budget.js','piechart-shared.js','piechart-entry-flows.js','piechart-fdm-flows.js','piechart-chart-data.js'):
    source=(root/name).read_text().replace('</script','<\\/script')
    html,count=re.subn(r'<script src="'+re.escape(name)+r'\?[^\"]+"></script>',lambda m:'<script>'+source+'</script>',html)
    assert count==1,(name,count)
html,count=re.subn(r'<script type="module" src="piechart-db.js\?[^\"]+"></script>','',html)
assert count==1

# Fulfil dynamically loaded local reference scripts in the isolated browser fixture.
import json
reference_files=['nz-concise-2021.js','au-afcd-r3.js','usda-foundation-2026.js','nz-foodfiles-2024-fibre.js','afcd-food-groups-r3.js','fibre-groups.js']
reference_sources={name:(root/name).read_text() for name in reference_files}
loader_fixture="<script>(()=>{const sources="+json.dumps(reference_sources).replace('</script','<\\/script')+";const append=document.head.append.bind(document.head);document.head.append=(...nodes)=>{for(const node of nodes){const file=node.getAttribute?.('src')?.split('?')[0]?.split('/').pop();if(sources[file]){queueMicrotask(()=>{(0,eval)(sources[file]);node.onload?.();});}else append(node);}};})();</script>"
html=html.replace('</head>',loader_fixture+'</head>',1)
fixture='''<script>
(function(){
const food={id:'food-abcdef123456',type:'Food Item',name:'Brown Rice',approved:true,baseUnit:'g',favorite:true,
 values:{calories:115.4,energyKj:482.83,protein:2.3,fats:0.9,carbs:24,fibre:1.8}};
const water={id:'water-abcdef12345',type:'Food Item',name:'Water',approved:true,baseUnit:'mL',favorite:true,measures:[{label:'bottle',amount:850}],
 waterRemainderPercent:100,values:{calories:0,energyKj:0,protein:0,fats:0,carbs:0,fibre:0}};
const dish={id:'dish-water123456',type:'Dish',name:'Wet Dish',approved:true,favorite:true,components:[{key:'w',itemId:water.id,quantity:400,unit:'base'},{key:'r',itemId:food.id,quantity:100,unit:'base'}]};
const meal={id:'meal-water123456',type:'Meal',name:'Wet Meal',approved:true,favorite:true,components:[{key:'d',itemId:dish.id,quantity:1,unit:'whole'}]};
const juice={id:'juice-12345678',type:'Food Item',name:'Juice',approved:true,baseUnit:'mL',favorite:true,waterRemainderPercent:100,values:{calories:40,energyKj:167.36,protein:0,fats:0,carbs:10,fibre:0}};
const dry={id:'dry-dish123456',type:'Dish',name:'Dry Dish',approved:true,favorite:true,components:[{key:'r',itemId:food.id,quantity:100,unit:'base'}]};
const today=window.PieChartShared.localDay();
const st={mode:'connected',uid:'test-user',initialRemoteFoods:true,foods:[food,water,dish,meal,dry,juice],activityLibrary:[],activityLibraryLoaded:true,
 libraryRevision:1,graphRevision:1,favoritesLoaded:true,targetsLoaded:true,targets:{},details:{heightCm:176},
 weights:[],waters:[{id:"legacy",date:today,ml:200}],foodEntries:[],activityDays:[],stepDays:[],noomDays:[{date:today,noom:{waterMl:300}}],
 weightsLoaded:true,watersLoaded:true,foodEntriesLoaded:true,activityDaysLoaded:true,stepDaysLoaded:true};
const subscribers=new Set(); const notify=()=>{st.graphRevision++;
 window.dispatchEvent(new CustomEvent('piechart-db-state',{detail:st}));subscribers.forEach(fn=>fn(st));};
window.__writes={food:[],water:[],weight:[]};
window.PieChartDB={state:st,subscribe(fn){subscribers.add(fn);fn(st);return()=>subscribers.delete(fn)},
 recordFood(date,payload){window.__writes.food.push({date,payload});st.foodEntries.push({...payload,id:'record-food-'+window.__writes.food.length,date,
 createdAt:new Date().toISOString()});notify();return 'record-food';},
 recordWater(date,ml,item){window.__writes.water.push({date,ml,item:item.id});return 'record-water';},
 recordWeight(date,kg){window.__writes.weight.push({date,kg});return 'record-weight';},
 updateFoodEntry(id,changes){Object.assign(st.foodEntries.find(e=>e.id===id),changes);notify();},deleteFoodEntry(id){st.foodEntries=st.foodEntries.filter(e=>e.id!==id);notify();},deleteWaterEntry(id){st.waters=st.waters.filter(e=>e.id!==id);notify();},deleteWeight(){},saveFavorite(){},saveFoodChanges(){return true;}};
})();
</script>'''
html,count=re.subn(r'<script>/\* PieChart v\d+\.\d+\.\d+ — historical data preparation separated from graph drawing',lambda m:fixture+m.group(0),html)
assert count==1
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-dev-shm-usage'])
    page=browser.new_page(viewport={'width':390,'height':850});errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_content(html,wait_until='domcontentloaded',timeout=30000)
    page.evaluate("window.dispatchEvent(new CustomEvent('piechart-db-state',{detail:window.PieChartDB.state}))")
    def open_metric(name):
        page.locator(f'.metric[data-key="{name}"]').dblclick()
        assert not page.locator('#entry-backdrop').is_hidden()
    # Reference data must not be evaluated at startup or merely opening favourites.
    unloaded="!window.PIE_NZ_CONCISE_REFERENCE && !window.PIE_AFCD_REFERENCE && !window.PIE_USDA_FOUNDATION_REFERENCE"
    assert page.evaluate(unloaded)
    open_metric('calories')
    assert page.evaluate(unloaded)
    search=page.locator('#food-library-search')
    search.fill('a');assert page.evaluate(unloaded)
    search.fill('apple')
    page.wait_for_function("window.PIE_NZ_CONCISE_REFERENCE && window.PIE_AFCD_REFERENCE && window.PIE_USDA_FOUNDATION_REFERENCE")
    page.locator('#food-result-groups .external').first.wait_for()
    assert page.locator('#food-result-groups .food-source-tag.nz').count()>0
    assert page.locator('#food-result-groups .food-source-tag.au').count()>0
    assert page.locator('#food-result-groups .food-source-tag.usda').count()>0
    search.fill('');search.blur();page.locator('#entry-close').click()
    print('PASS reference tables deferred until text lookup; all three sources searchable')
    # Food entry, backwards navigation, and diary restoration.
    open_metric('calories')
    assert page.locator('#food-library-search').count()==1
    assert page.locator('#diary-records').count()==1
    page.locator('#diary-favourites-results .food-result').filter(has_text='Brown Rice').click()
    assert page.locator('#food-review').is_visible()
    page.locator('#entry-close').click()
    assert page.locator('#food-library-search').is_visible()
    page.locator('#diary-favourites-results .food-result').filter(has_text='Brown Rice').click()
    page.locator('#food-record-serving').click()
    assert page.locator('#food-record-form').count()==1
    page.locator('#food-record-form button[type=submit]').click()
    assert page.evaluate('window.__writes.food.length')==1
    assert 'Brown Rice' in page.locator('#diary-records').inner_text()
    assert '115 kcal' in page.locator('#diary-records').inner_text()
    assert page.evaluate('window.__writes.food[0].payload.nutrition.calories')==115.4
    page.locator('#entry-close').click()
    assert page.locator('#entry-backdrop').is_hidden()
    print('PASS Food: Today -> favourite -> review -> Back -> record serving -> private diary')
    # Water favourites additionally require the specific Water Food Item.
    open_metric('calories')
    fav=page.locator('#diary-favourites-results')
    assert all(name not in fav.inner_text() for name in ['Wet Dish','Wet Meal'])
    assert 'Juice' in fav.inner_text()
    page.locator('#food-library-search').fill('Wet')
    assert 'Wet Meal' in page.locator('#food-result-groups').inner_text()
    page.locator('#entry-close').click()
    open_metric('water')
    assert 'water' in page.locator('#entry-heading').inner_text().lower()
    assert page.locator('#food-daily-remaining').evaluate("el=>el.classList.contains('water')")
    fav=page.locator('#diary-favourites-results')
    assert all('★ '+name in fav.inner_text() for name in ['Water','Wet Dish','Wet Meal'])
    assert all(name not in fav.inner_text() for name in ['Brown Rice','Dry Dish','Juice'])
    records=page.locator('#diary-records')
    assert 'Noom daily water total' in records.inner_text() and 'Earlier water recording' in records.inner_text()
    assert 'Brown Rice' not in records.inner_text()
    search=page.locator('#food-library-search')
    search.fill('Brown Rice')
    assert not any('Brown Rice' in x for x in page.locator('#food-result-groups .food-result:not(.food-create-row)').all_inner_texts())
    search.fill('Wet')
    assert '★ Wet Meal' in page.locator('#food-result-groups').inner_text()
    search.fill('');search.blur()
    fav.get_by_role('button',name='Water',exact=False).click()
    page.locator('#food-record-serving').click()
    page.locator('#food-record-unit').select_option('measure:bottle')
    page.locator('#food-record-form button[type=submit]').click()
    assert page.evaluate('window.__writes.food.length')==2
    assert page.evaluate('window.__writes.food[1].payload.waterMl')==850
    assert page.evaluate('window.__writes.water.length')==0
    assert 'water' in page.locator('#entry-heading').inner_text().lower()
    assert '850 mL' in records.inner_text()
    assert records.locator('.food-diary-line').filter(has=page.get_by_role('button',name='Delete Water recorded serving')).locator('.food-diary-qty').inner_text()=='x1'
    records.get_by_role('button',name=re.compile(r'^Water \d+ mL towards water')).click()
    page.locator('#diary-edit-qty').dblclick()
    page.locator('#diary-edit-qty').fill('0.5')
    page.locator('#diary-edit-form button[type=submit]').click()
    assert '425 mL' in records.inner_text()
    assert records.locator('.food-diary-line').filter(has=page.get_by_role('button',name='Delete Water recorded serving')).locator('.food-diary-qty').inner_text()=='x0.5'
    assert 'water' in page.locator('#entry-heading').inner_text().lower()
    page.locator('#entry-close').click()
    open_metric('calories')
    assert records.get_by_role('button',name='Delete Water recorded serving').count()==0 and 'Brown Rice' in records.inner_text()
    assert page.evaluate("window.PieChartDB.state.foodEntries.some(e=>e.name==='Water' && e.waterMl===425)")
    # Food and Water consult the same private serving history, including edits.
    fav.get_by_role('button',name='Water',exact=False).click()
    page.locator('#food-record-serving').click()
    assert page.locator('#food-record-unit').input_value()=='measure:bottle'
    assert page.locator('#food-record-quantity').input_value()=='0.5'
    page.locator('#food-record-cancel').click()
    if page.locator('#food-review').is_visible():page.locator('#entry-close').click()
    page.locator('#entry-close').click()
    open_metric('water')
    page.on('dialog',lambda d:d.accept())
    records.get_by_role('button',name='Delete Water recorded serving').click()
    assert records.get_by_role('button',name='Delete Water recorded serving').count()==0
    page.locator('#entry-close').click()
    open_metric('calories')
    assert records.get_by_role('button',name='Delete Water recorded serving').count()==0 and 'Brown Rice' in records.inner_text()
    page.locator('#entry-close').click()
    # Creating a water favourite uses the existing Food Item editor and serving form.
    open_metric('water')
    search.fill('Small Glass')
    page.locator('#food-result-groups .food-create-row').first.click()
    page.locator('#food-base-unit').select_option('mL')
    page.locator('#food-favourite').check()
    page.locator('#food-counts-as-water').check()
    for field in ['food-energy-kj','food-n-protein','food-n-fats','food-n-carbs','food-n-fibre']:
        page.locator('#'+field).dblclick()
        page.locator('#'+field).fill('0')
    assert page.locator('.measure-name').count()==1
    assert page.locator('.measure-name').input_value()==''
    page.locator('.measure-name').fill('glass')
    page.locator('.food-serving-conversion input').dblclick()
    page.locator('.food-serving-conversion input').fill('150')
    page.locator('#food-approve').click()
    assert page.locator('#food-record-form').count()==0
    search.fill('Small Glass')
    page.locator('#food-result-groups .food-result').filter(has_text='Small Glass').first.click()
    page.locator('#food-measures .measure-record').first.click()
    assert page.evaluate('window.__writes.food.at(-1).payload.waterMl')==150
    assert 'Small Glass' in records.inner_text()
    assert 'Small Glass' not in fav.inner_text()
    page.locator('#entry-close').click()
    print('PASS Water: shared favourites, nested recipes, search, historical records, record, edit, delete and cross-diary consistency')
    # Weight entry with cancel should not record or leave stale screen history.
    open_metric('weight')
    assert page.locator('#weight-form').count()==1
    page.locator('#weight-cancel').click()
    assert page.evaluate('window.__writes.weight.length')==0
    assert page.locator('#entry-backdrop').is_hidden()
    print('PASS Weight: form -> Cancel without recording')
    # Simulate the public adapter events exercised by test_db_adapter.mjs.
    # Temporary listener loss must retain the actual open editor and its draft.
    open_metric('weight')
    field=page.locator('#weight-form input[type=number]').first
    field.dblclick();field.fill('73.25')
    page.evaluate("""() => {const st=window.PieChartDB.state;st.connectionError='Temporarily unavailable';window.dispatchEvent(new CustomEvent('piechart-db-state',{detail:st}));}""")
    assert page.locator('#weight-form').is_visible() and field.input_value()=='73.25'
    page.evaluate("""() => {const st=window.PieChartDB.state;st.connectionError='';window.dispatchEvent(new CustomEvent('piechart-db-state',{detail:st}));}""")
    assert page.locator('#weight-form').is_visible() and field.input_value()=='73.25'
    page.evaluate("""() => {const st=window.PieChartDB.state;st.mode='not-authorized';st.weights=[];st.foodEntries=[];st.waters=[];st.noomDays=[];st.stepDays=[];st.activityDays=[];st.foods=[];st.initialRemoteFoods=false;st.weightsLoaded=false;st.graphRevision++;st.libraryRevision++;window.dispatchEvent(new CustomEvent('piechart-db-state',{detail:st}));}""")
    assert page.locator('#entry-backdrop').is_hidden() and page.locator('#weight-form').count()==0
    assert page.evaluate('window.__writes.weight.length')==0
    print('PASS Session: connection error and recovery retain open form; confirmed access loss clears it')
    assert errors==[],errors
    print('PASS no JavaScript page errors')
    browser.close()

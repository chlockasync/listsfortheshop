"""End-to-end FDM editor regression tests with simulated signed-in Firestore.
Requires Python Playwright and Chromium. Never modifies a real library.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import re
root=Path(__file__).resolve().parents[1]
html=(root/'index.html').read_text()
for name in [
             'activity-math.js','calorie-budget.js','piechart-shared.js',
             'piechart-entry-flows.js','piechart-fdm-flows.js','piechart-chart-data.js']:
    source=(root/name).read_text().replace('</script','<\\/script')
    html,count=re.subn(r'<script src="'+re.escape(name)+r'\?[^"]+"></script>',
                       lambda m:'<script>'+source+'</script>',html)
    assert count==1,(name,count)
html,count=re.subn(r'<script type="module" src="piechart-db.js\?[^"]+"></script>','',html)
assert count==1

# Fulfil dynamically loaded local reference scripts in the isolated browser fixture.
import json
reference_files=['nz-concise-2021.js','au-afcd-r3.js','usda-foundation-2026.js','nz-foodfiles-2024-fibre.js','afcd-food-groups-r3.js','fibre-groups.js']
reference_sources={name:(root/name).read_text() for name in reference_files}
loader_fixture="<script>(()=>{const sources="+json.dumps(reference_sources).replace('</script','<\\/script')+";const append=document.head.append.bind(document.head);document.head.append=(...nodes)=>{for(const node of nodes){const file=node.getAttribute?.('src')?.split('?')[0]?.split('/').pop();if(sources[file]){queueMicrotask(()=>{(0,eval)(sources[file]);node.onload?.();});}else append(node);}};})();</script>"
html=html.replace('</head>',loader_fixture+'</head>',1)
fixture='''<script>(function(){
Object.defineProperty(window.crypto,'randomUUID',{value:(()=>{let n=0;return ()=> 'test-food-id-'+(++n);})()});
const rice={id:'food-rice-12345',type:'Food Item',name:'Brown Rice',approved:true,baseUnit:'g',favorite:true,
 source:'Manual entry',measures:[{label:'1 cup of rice',amount:150}],values:{calories:115,energyKj:481,protein:2.3,fats:0.9,carbs:24,fibre:1.8}};
const apple={id:'food-apple-12345',type:'Food Item',name:'Apple',approved:true,baseUnit:'g',favorite:false,
 source:'Manual entry',values:{calories:52,energyKj:218,protein:0.3,fats:0.2,carbs:14,fibre:2.4}};
const dish={id:'dish-existing-123',type:'Dish',name:'Rice Bowl',approved:true,baseUnit:'g',source:'User recipe',favorite:true,
 linked:false,components:[{key:'row-rice',itemId:rice.id,quantity:100,unit:'base'}],
 values:{calories:115,energyKj:481,protein:2.3,fats:0.9,carbs:24,fibre:1.8},totalWeight:100};
const st={mode:'connected',uid:'food-editor-test',initialRemoteFoods:true,foods:[rice,apple,dish],activityLibrary:[],activityLibraryLoaded:true,
 libraryRevision:1,graphRevision:1,measureTypes:['Bottle','Cup','Packet'],measureTypesLoaded:true,favoritesLoaded:true,targetsLoaded:true,targets:{},details:{heightCm:176},
 weights:[],waters:[],foodEntries:[],activityDays:[],stepDays:[],noomDays:[],
 weightsLoaded:true,watersLoaded:true,foodEntriesLoaded:true,activityDaysLoaded:true,stepDaysLoaded:true};
const subscribers=new Set();const notify=()=>{window.dispatchEvent(new CustomEvent('piechart-db-state',{detail:st}));subscribers.forEach(f=>f(st));};
window.__writes={library:[],record:[]};
window.PieChartDB={state:st,subscribe(f){subscribers.add(f);f(st);return()=>subscribers.delete(f);},
 saveFoodChanges(previous,next){window.__writes.library.push({previous,next:structuredClone(next)});st.foods=structuredClone(next);return true;},
 recordFood(date,payload){window.__writes.record.push({date,payload});st.foodEntries.push({...payload,date,id:'serving-1',createdAt:new Date().toISOString()});st.graphRevision++;notify();return 'serving-1';},
 changeMeasureType(oldName,newName){window.__measureChanges=(window.__measureChanges||[]).concat([[oldName,newName]]);st.measureTypes=oldName===null?[...st.measureTypes,newName]:st.measureTypes.flatMap(n=>n!==oldName?[n]:newName===null?[]:[newName]);notify();return true;},
 reorderMeasureTypes(order){st.measureTypes=order;notify();},saveWaterFavouriteThreshold(value){st.waterFavouriteThreshold=value;notify();},
 saveFavorite(){},deleteFoodEntry(){},deleteWaterEntry(){},recordWater(){},recordWeight(){}
};
})();</script>'''
html,count=re.subn(r'<script>/\* PieChart v\d+\.\d+\.\d+ — historical data preparation separated from graph drawing',lambda m:fixture+m.group(0),html)
assert count==1,count
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-dev-shm-usage'])
    def setup():
        page=browser.new_page(viewport={'width':390,'height':850});errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.set_content(html,wait_until='domcontentloaded',timeout=30000)
        page.evaluate("window.dispatchEvent(new CustomEvent('piechart-db-state',{detail:window.PieChartDB.state}))")
        page.locator('.settings-button:not(.date-button)').first.click()
        page.locator('#settings-food-library').click()
        return page,errors
    def click_result(page,name):
        page.locator('#food-library-search').fill(name)
        page.locator('#food-result-groups .food-result').filter(has=page.locator('.food-result-title',has_text=name)).first.click()
    def open_item(page):
        click_result(page,'Brown Rice')
        assert page.locator('#food-review').is_visible()
    def assert_clean(errors):
        assert not errors,errors
    # A changed shared Food Item opens only the two save choices;
    # the separate serving Record never changes the shared definition.
    page,errors=setup();open_item(page)
    row=page.locator('#food-measures .food-measure-row').first
    assert row.evaluate("el=>[...el.children].map(c=>c.classList[0])")==['recipe-grip','measure-remove','food-measure-amount','measure-picker','entry-affirm','food-serving-conversion']
    assert row.locator('.fdm-quantity-options button').all_text_contents()[:18]==['1/4','1/3','1/2','2/3','3/4','0.1','0.2','0.3','0.4','0.5','0.6','0.7','0.8','0.9','1','2','3','4']
    row.locator('.fdm-quantity-arrow').click()
    row.locator('.fdm-quantity-options button[data-label="1/3"]').click()
    assert float(row.locator('.measure-grams').input_value())==1/3
    assert row.locator('.fdm-quantity-label').inner_text()=='1/3'
    row.locator('.fdm-quantity-arrow').click()
    row.locator('.fdm-quantity-options button[data-label="1"]').click()
    assert row.locator('.measure-record').evaluate("el=>getComputedStyle(el).backgroundColor")=='rgb(130, 98, 207)'
    assert row.locator('.measure-grams').evaluate("el=>el.clientWidth>=60 && getComputedStyle(el).paddingRight==='24px'")
    assert page.locator('#food-review .food-review-actions').evaluate("el=>getComputedStyle(el).position")=='static'
    page.locator('#food-n-protein').dblclick()
    page.locator('#food-n-protein').fill('3.8')
    page.locator('#food-approve').click()
    assert page.locator('.fdm-save-dialog').count()==1
    assert page.locator('.fdm-save-dialog [data-action]').all_text_contents()==[
        'Update original Food Item','Save as new Food Item']
    page.locator('.fdm-save-close').click()
    row.locator('.measure-grams').dblclick()
    row.locator('.measure-grams').fill('0.7')
    page.locator('#food-measures .measure-record').first.click()
    assert not page.evaluate('window.__writes.library')
    assert len(page.evaluate('window.__writes.record'))==1
    assert page.evaluate('window.__writes.record[0].payload.quantity')==0.7
    assert page.evaluate('window.__writes.record[0].payload.snapshotBasis.quantity')==0.7
    assert page.evaluate('window.__writes.record[0].payload.nutrition.protein')==3.99
    assert 'x0.7' in page.locator('#diary-records').inner_text()
    assert not page.evaluate('window.__writes.library')
    assert_clean(errors);print('PASS Food Item: changed draft -> Record, shared library untouched');page.close()
    # Open directly from favourites, then request the real fibre estimator.
    page,errors=setup()
    assert page.evaluate('!window.PIE_AFCD_REFERENCE && !window.PIE_FIBRE_GROUP_ESTIMATOR')
    page.locator('#food-result-groups .food-result').filter(has_text='Brown Rice').first.click()
    page.locator('#food-estimate-fibre').click()
    page.wait_for_function('window.PIE_FIBRE_GROUP_ESTIMATOR && window.PIE_AFCD_REFERENCE && window.PIE_USDA_FOUNDATION_REFERENCE && window.PIE_NZ_FOODFILES_FIBRE_REFERENCE')
    page.wait_for_function("document.querySelector('#food-fibre-reference').innerText.includes('Rice')")
    assert float(page.locator('#food-n-fibre').input_value())>0
    assert_clean(errors);page.close();print('PASS real fibre estimate loads its reference dependencies on demand')
    # Controlled estimate tests the draft UI independently of the estimator algorithm.
    page,errors=setup()
    page.evaluate("""window.PIE_FIBRE_GROUP_ESTIMATOR={suggest:()=>({value:3.25,groupName:'Rice',groupId:'rice',baseUnit:'g',count:2,min:2,max:4,variation:'moderate',references:[]})}""")
    open_item(page)
    page.locator('#food-estimate-fibre').click()
    assert page.locator('#food-n-fibre').input_value()=='3.25'
    assert 'Rice' in page.locator('#food-fibre-reference').inner_text()
    assert page.get_by_role('button',name='Use this estimate').count()==0
    assert not page.evaluate('window.__writes.library')
    page.locator('#food-n-fibre').dblclick()
    assert page.locator('#food-n-fibre').evaluate("el=>getComputedStyle(el).outlineStyle")=='none'
    assert page.locator('#food-n-fibre').evaluate("el=>getComputedStyle(el.parentElement).boxShadow")=='none'
    page.locator('#food-n-fibre').fill('2.75')
    page.locator('#food-approve').click()
    page.locator('.fdm-save-dialog [data-action="update"]').click()
    saved=next(f for f in page.evaluate('window.__writes.library[0].next') if f['id']=='food-rice-12345')
    assert saved['values']['fibre']==2.75 and saved['fibreEstimate'] is None
    assert_clean(errors);print('PASS Food Item: estimate fills editable draft, no focus box, manual override saved');page.close()
    # Update original only after the explicit confirmation; same identifier retained.
    page,errors=setup();open_item(page)
    page.locator('#food-n-protein').dblclick();page.locator('#food-n-protein').fill('3.8')
    page.locator('#food-approve').click()
    page.locator('.fdm-save-dialog [data-action="update"]').click()
    writes=page.evaluate('window.__writes')
    assert len(writes['library'])==1,writes
    original=[f for f in writes['library'][0]['next'] if f['id']=='food-rice-12345'][0]
    assert original['values']['protein']==3.8,original
    assert not writes['record']
    assert_clean(errors);print('PASS Food Item: Update original saves same ID without diary record');page.close()
    # Save as new creates a distinct Food Item (no unapproved overwrites).
    page,errors=setup();open_item(page)
    page.locator('#food-n-protein').dblclick();page.locator('#food-n-protein').fill('3.8')
    page.locator('#food-approve').click()
    page.locator('.fdm-save-dialog [data-action="new"]').click()
    assert page.locator('#library-new-name').input_value()=='Brown Rice'
    page.locator('#library-new-name').fill('Brown Rice Variation')
    page.locator('.fdm-save-dialog .fdm-new-submit').click()
    writes=page.evaluate('window.__writes')
    assert len(writes['library'])==1,writes
    names=[f['name'] for f in writes['library'][0]['next']]
    assert 'Brown Rice' in names and 'Brown Rice Variation' in names,names
    assert page.locator('#food-record-form').count()==0
    assert_clean(errors);print('PASS Food Item: Save as new preserves original without recording');page.close()
    # Nested recipe: adding a new ingredient opens Food Item review, then Back
    # restores the in-progress recipe's name, ingredient list, and submit handler.
    page,errors=setup()
    page.locator('#food-library-search').fill('Garden Dish')
    rows=page.locator('#food-result-groups .food-create-row')
    assert rows.locator('.food-result-title').all_text_contents()==[
        '+ Add new Food Item · Garden Dish','+ Make a Dish · Garden Dish','+ Put together a Meal · Garden Dish']
    assert rows.locator('.food-source-tag').all_text_contents()==['Manual','Manual','Manual']
    assert rows.locator('.food-source-tag').evaluate_all("els=>els.every(el=>el.className==='food-source-tag')")
    page.locator('#food-make-dish').click()
    assert page.locator('#recipe-name').count()==1
    assert page.locator('#recipe-name').input_value()=='Garden Dish'
    assert page.locator('#recipe-name').evaluate("el=>el.parentElement.nextElementSibling.querySelector('#recipe-favourite')!==null")
    page.locator('#recipe-item-search').fill('Apple')
    page.locator('#recipe-pick-list .food-result').filter(has_text='Apple').first.click()
    assert page.locator('#recipe-lines .recipe-line').count()==1
    line=page.locator('#recipe-lines .recipe-line').first
    assert line.evaluate("el=>[...el.children].map(c=>c.classList[0]||c.tagName)")==['recipe-grip','recipe-remove','recipe-line-title','fdm-quantity-picker','SELECT']
    assert line.locator('.fdm-quantity-options button').all_text_contents()[:5]==['1/4','1/3','1/2','2/3','3/4']
    assert page.locator('#recipe-yield .fdm-quantity-options button').all_text_contents()[:5]==['1/4','1/3','1/2','2/3','3/4']
    assert page.locator('#recipe-save').evaluate("el=>getComputedStyle(el.parentElement).position")=='static'
    page.locator('#recipe-item-search').fill('New Pumpkin')
    page.locator('#recipe-pick-list .food-create-row').first.click()
    assert page.locator('#food-review').is_visible()
    page.locator('#food-back').click()
    assert page.locator('#recipe-name').input_value()=='Garden Dish'
    assert page.locator('#recipe-lines .recipe-line').count()==1
    page.locator('#recipe-save').click()
    assert page.locator('#food-record-form').count()==0
    writes=page.evaluate('window.__writes')
    assert len(writes['library'])==1,writes
    dish=[f for f in writes['library'][0]['next'] if f['name']=='Garden Dish'][0]
    assert dish['type']=='Dish' and len(dish['components'])==1,dish
    assert not writes['record']
    assert_clean(errors);print('PASS Dish: nested ingredient editor Back restores draft and Save records separately');page.close()
    # Recipe variation must remain linked to its parent and must not replace it.
    page,errors=setup();click_result(page,'Rice Bowl')
    assert page.locator('#recipe-name').input_value()=='Rice Bowl'
    page.locator('#recipe-name').fill('Rice Bowl Special')
    page.locator('#recipe-save').click()
    assert page.locator('.fdm-save-dialog').count()==1
    page.locator('.fdm-save-dialog [data-action="new"]').click()
    page.locator('#library-new-name').fill('Rice Bowl Special')
    page.locator('.fdm-save-dialog .fdm-new-submit').click()
    writes=page.evaluate('window.__writes')
    assert len(writes['library'])==1,writes
    recipes=[f for f in writes['library'][0]['next'] if f['type']=='Dish']
    original=next(f for f in recipes if f['id']=='dish-existing-123')
    variant=next(f for f in recipes if f['name']=='Rice Bowl Special')
    assert original['name']=='Rice Bowl' and variant['id']!=original['id']
    assert variant['linked'] and variant['parentId']==original['id'],variant
    assert page.locator('#food-record-form').count()==0
    assert_clean(errors);print('PASS Dish: Save as new variation linked to parent, original intact');page.close()
    # Meal may contain a saved Dish as a whole component.
    page,errors=setup()
    page.locator('#food-library-search').fill('Lunch Platter')
    page.locator('#food-make-meal').click()
    assert page.locator('#recipe-name').input_value()=='Lunch Platter'
    assert page.locator('#recipe-name').evaluate("el=>el.parentElement.nextElementSibling.querySelector('#recipe-favourite')!==null")
    page.locator('#recipe-item-search').fill('Rice Bowl')
    page.locator('#recipe-pick-list .food-result').filter(has_text='Rice Bowl').first.click()
    assert page.locator('#recipe-lines .recipe-line').count()==1
    page.locator('#recipe-save').click()
    writes=page.evaluate('window.__writes')
    meal=next(f for f in writes['library'][0]['next'] if f['name']=='Lunch Platter')
    assert meal['type']=='Meal' and len(meal['components'])==1,meal
    assert meal['components'][0]['itemId']=='dish-existing-123',meal
    assert meal['components'][0]['unit']=='whole',meal
    assert page.locator('#food-record-form').count()==0
    assert_clean(errors);print('PASS Meal: nested Dish stored as whole component and recording separate');page.close()
    page,errors=setup()
    page.locator('#food-library-search').fill('Custom Test')
    page.locator('#food-result-groups .food-create-row').first.click()
    assert page.locator('.measure-name').count()==1
    assert page.locator('.measure-name').input_value()==''
    assert page.locator('.measure-name').get_attribute('placeholder') is None
    assert page.locator('.measure-grams').get_attribute('placeholder') is None
    page.locator('.measure-toggle').click()
    assert page.locator('.measure-option').all_inner_texts()==['Bottle','Cup','Packet']
    page.locator('.measure-name').fill('cu')
    assert page.locator('.measure-option').all_inner_texts()==['Cup']
    page.locator('.measure-option').click()
    assert page.locator('.measure-name').input_value()=='Cup'
    assert page.locator('.measure-options').is_hidden()
    assert page.locator('#food-measures').evaluate("el=>!!(el.compareDocumentPosition(document.querySelector('#food-base-unit'))&Node.DOCUMENT_POSITION_FOLLOWING)")
    page.locator('.measure-name').fill('Custom cup')
    assert page.evaluate('window.PieChartDB.state.measureTypes')==['Bottle','Cup','Packet']
    ids=['food-energy-kj','food-n-protein','food-n-fats','food-n-carbs','food-n-fibre']
    page.locator('#'+ids[0]).dblclick()
    for field in ids:
        assert page.locator('#'+field).evaluate('el=>document.activeElement===el && !el.readOnly')
        page.locator('#'+field).fill('0')
        page.locator('#'+field).press('Enter')
    assert page.locator('#food-review').is_visible()
    assert not page.evaluate('window.__writes.library.length')
    assert not page.locator('#food-n-fibre').evaluate('el=>document.activeElement===el')
    page.locator('#food-n-protein').dblclick()
    page.locator('#food-n-fats').dblclick()
    assert page.locator('#food-n-fats').evaluate('el=>document.activeElement===el && !el.readOnly')
    assert page.locator('#food-n-protein').evaluate('el=>el.readOnly')
    assert_clean(errors);page.close();print('PASS new measures and nutrient keyboard navigation')
    page,errors=setup();open_item(page)
    assert page.locator('#food-measures .measure-name').first.input_value()=='1 cup of rice'
    assert_clean(errors);page.close();print('PASS measure names retain leading number')
    page,errors=setup()
    page.locator('#entry-close').click()
    page.locator('#settings-measure-types').click()
    page.locator('#measure-type-new').fill('Mug')
    page.locator('#measure-type-add').click()
    row=page.locator('#measure-type-rows .food-measure-row').filter(has=page.get_by_role('button',name='Remove Mug'))
    row.locator('input').fill('Travel Mug');row.locator('input').press('Enter')
    assert page.get_by_role('button',name='Save',exact=True).count()==0
    grip=page.get_by_role('button',name='Drag to reorder Travel Mug')
    start=grip.bounding_box();end=page.get_by_role('button',name='Drag to reorder Bottle').bounding_box()
    page.mouse.move(start['x']+start['width']/2,start['y']+start['height']/2);page.mouse.down();page.mouse.move(end['x']+end['width']/2,end['y']+2,steps=10);page.mouse.up()
    assert page.evaluate('window.PieChartDB.state.measureTypes')==['Travel Mug','Bottle','Cup','Packet']
    page.get_by_role('button',name='Remove Travel Mug').click()
    assert page.evaluate('window.__measureChanges')==[[None,'Mug'],['Mug','Travel Mug'],['Travel Mug',None]]
    assert not page.evaluate('window.__writes.library.length')
    page.locator('#entry-close').click();page.locator('#settings-configuration').click()
    threshold=page.locator('#water-favourite-threshold');threshold.dblclick();threshold.fill('250');threshold.press('Enter')
    assert page.evaluate('window.PieChartDB.state.waterFavouriteThreshold')==250
    assert_clean(errors);page.close();print('PASS shared measure settings add, rename, reorder, remove and personal configuration')
    # Simulate the Android intent/return and browser storage at the transport
    # boundary only. Run the real form, lifecycle, and validation handlers.
    import json
    from urllib.parse import quote
    key='piechartFoodScanHandoffV1'
    def notify(page,mode=None):
        page.evaluate("mode=>{if(mode)PieChartDB.state.mode=mode;window.dispatchEvent(new CustomEvent('piechart-db-state',{detail:PieChartDB.state}));}",mode)
    def scan_page(pending=None,hash='',uid='food-editor-test',mode='connected'):
        page=browser.new_page(viewport={'width':390,'height':850},user_agent='Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36')
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        storage={} if pending is None else {key:json.dumps(pending)}
        fixture2='''<script>
        window.__scanStore=STORAGE;
        window.__clip=HASH.startsWith('PIECHART-SCAN-V1:')?HASH:'';window.__reads=0;window.__clipFail=false;
        Object.defineProperty(navigator,'clipboard',{value:{async readText(){window.__reads++;if(window.__clipFail)throw Error('denied');return window.__clip;}},configurable:true});
        document.hasFocus=()=>true;
        window.__scanLocation={protocol:'https:',pathname:'/PieChart/index.html',search:'',hash:HASH.startsWith('#')?HASH:'',href:'https://chlockasync.github.io/PieChart/index.html'};
        window.__scanHistory={state:null,replaceState(state,title,url){window.__scanLocation.hash=new URL(url,window.__scanLocation.href).hash;}};
        window.__scanStorage={getItem:k=>Object.hasOwn(window.__scanStore,k)?window.__scanStore[k]:null,setItem:(k,v)=>{window.__scanStore[k]=String(v)},removeItem:k=>{delete window.__scanStore[k]}};
        PieChartDB.state.uid=UID;PieChartDB.state.mode=MODE;
        </script>'''.replace('STORAGE',json.dumps(storage)).replace('HASH',json.dumps(hash)).replace('UID',json.dumps(uid)).replace('MODE',json.dumps(mode))
        pattern=r'(<script>/\* PieChart v\d+\.\d+\.\d+ — historical data preparation separated from graph drawing\. \*/\s*\(\(\) => \{\s*\'use strict\';)'
        test_html,n=re.subn(pattern,lambda m:fixture2+m.group(1)+"\nconst location=window.__scanLocation,history=window.__scanHistory,localStorage=window.__scanStorage;",html)
        assert n==1 and test_html.count('window.location.href=intent;')==1
        test_html=test_html.replace('window.location.href=intent;','window.__scanIntent=intent;')
        page.set_content(test_html,wait_until='domcontentloaded',timeout=30000);notify(page)
        return page,errors
    def start_scan(page):
        page.locator('#food-photo-nutrients').click()
        saved=page.evaluate('key=>JSON.parse(window.__scanStore[key])',key)
        assert saved['owner']['uid']=='food-editor-test' and page.evaluate('window.__scanIntent.startsWith("intent://scan?")')
        return saved
    def callback(saved,status='complete',**changes):
        result={'request':saved['id'],'status':status,'basis':'mL','fields':{
            'energy':{'printed':'200','unit':'kcal','status':'confirmed'},'protein':{'printed':'4.5','unit':'g','status':'provisional'},
            'fat':{'printed':'2','unit':'g','status':'confirmed'},'carbohydrate':{'printed':'33','unit':'g','status':'confirmed'},'fibre':{'printed':None,'unit':'g','status':'not_found'}}}
        result.update(changes);return 'PIECHART-SCAN-V1:'+json.dumps(result)
    def deliver(page,hash):
        page.evaluate("text=>{window.__clip=text;window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'));}",hash)
    def field(page,name):return page.locator('#food-'+name)
    def gone(page):return page.evaluate('key=>!Object.hasOwn(window.__scanStore,key)',key)
    def open_library(page):
        page.locator('.settings-button:not(.date-button)').first.click();assert page.locator('#settings-version').inner_text()==re.search(r'v\d+\.\d+\.\d+', page.title()).group();page.locator('#settings-food-library').click()
    # Existing page: do not recreate the editor, and do not save automatically.
    page,errors=scan_page();open_library(page);open_item(page)
    field(page,'name').fill('Unsaved Rice');page.locator('.measure-name').fill('My Cup')
    page.locator('.measure-grams').dblclick();page.locator('.measure-grams').fill('175')
    field(page,'n-protein').dblclick();field(page,'n-protein').fill('3.1')
    page.evaluate("window.__originalProtein=document.querySelector('#food-n-protein')")
    saved=start_scan(page)
    assert page.evaluate('window.__reads')==0
    deliver(page,callback(saved))
    assert field(page,'n-protein').input_value()=='4.5'
    assert page.evaluate("document.querySelector('#food-n-protein')===window.__originalProtein")
    assert field(page,'name').input_value()=='Unsaved Rice' and page.locator('.measure-name').input_value()=='My Cup'
    assert page.locator('.measure-grams').input_value()=='175' and field(page,'n-fibre').input_value()==''
    assert field(page,'base-unit').input_value()=='mL' and field(page,'energy-kj').input_value()=='836.8'
    assert page.locator('#food-whole-calories').inner_text()=='200' and page.locator('#food-np-status').inner_text()==''
    assert page.locator('.food-unit-input').evaluate_all("els=>els.every(el=>getComputedStyle(el).borderColor==='rgba(0, 0, 0, 0)' && getComputedStyle(el).backgroundColor==='rgba(0, 0, 0, 0)')")
    assert gone(page) and not page.evaluate('window.__writes.library.length')
    field(page,'n-protein').dblclick();field(page,'n-protein').fill('6.1');deliver(page,callback(saved));notify(page)
    assert field(page,'n-protein').input_value()=='6.1'
    assert page.locator('#food-scan-restore-values').count()==0 and page.locator('#food-photo-fallback').count()==0
    assert_clean(errors);page.close();print('PASS scanner live editor, silent result, uniform fields, duplicate and removed controls',flush=True)
    page,errors=scan_page();open_library(page);open_item(page)
    field(page,'n-protein').dblclick();field(page,'n-protein').fill('8.2');saved_cancel=start_scan(page)
    page.evaluate("window.__originalProtein=document.querySelector('#food-n-protein')")
    deliver(page,callback(saved_cancel,status='cancel'))
    assert field(page,'n-protein').input_value()=='8.2' and gone(page)
    assert page.evaluate("document.querySelector('#food-n-protein')===window.__originalProtein")
    assert_clean(errors);page.close();print('PASS scanner clipboard cancellation retains live editor',flush=True)
    # Fresh page must wait for the same authorised account.
    page,errors=scan_page(saved,callback(saved),mode='checking-membership');assert page.locator('#food-review').count()==0 and not gone(page)
    notify(page,'connected');assert page.locator('#food-review').is_visible()
    assert field(page,'name').input_value()=='Unsaved Rice' and page.locator('.measure-name').input_value()=='My Cup' and field(page,'n-protein').input_value()=='4.5'
    page.evaluate("window.__originalProtein=document.querySelector('#food-n-protein')");notify(page);page.evaluate("window.dispatchEvent(new Event('pageshow'));document.dispatchEvent(new Event('visibilitychange'))")
    assert page.evaluate("document.querySelector('#food-n-protein')===window.__originalProtein")
    page.locator('#food-back').click();page.locator('#entry-close').click();assert page.locator('#settings-food-library').is_visible()
    assert_clean(errors);page.close();print('PASS scanner fresh page account readiness, single restoration, Settings navigation',flush=True)
    page,errors=scan_page(saved,callback(saved),uid='other-user',mode='checking-membership');notify(page,'connected')
    assert page.locator('#food-review').count()==0 and gone(page);assert_clean(errors);page.close();print('PASS scanner account isolation',flush=True)
    for hash,message in [(callback(saved,status='cancel'),''),('#piechart-scan-missing='+saved['id'],'Companion did not open')]:
        page,errors=scan_page(saved,hash,mode='checking-membership');notify(page,'connected')
        assert field(page,'n-protein').input_value()=='3.1' and (message in page.locator('#food-np-status').inner_text() if message else page.locator('#food-np-status').inner_text()=='') and gone(page)
        assert_clean(errors);page.close()
    page,errors=scan_page(saved,callback(saved,request='wrong'),mode='checking-membership');notify(page,'connected')
    assert field(page,'n-protein').input_value()=='3.1' and gone(page);deliver(page,callback(saved));assert field(page,'n-protein').input_value()=='3.1'
    assert_clean(errors);page.close()
    page,errors=scan_page(saved,'',mode='checking-membership');notify(page,'connected');assert field(page,'n-protein').input_value()=='3.1'
    page.locator('#food-back').click();assert gone(page);deliver(page,callback(saved));assert page.locator('#food-review').is_hidden()
    assert_clean(errors);page.close();print('PASS scanner cancel, missing, invalid and abandoned return',flush=True)
    page,errors=scan_page();open_library(page);open_item(page)
    assert page.evaluate('window.__reads')==0
    saved_denied=start_scan(page);page.evaluate('window.__clipFail=true');deliver(page,callback(saved_denied))
    assert 'Clipboard access unavailable' in page.locator('#food-np-status').inner_text() and gone(page)
    assert field(page,'n-protein').input_value()=='2.3'
    assert_clean(errors);page.close();print('PASS scanner clipboard permission failure preserves existing form',flush=True)
    page,errors=scan_page();open_library(page)
    page.locator('#food-library-search').fill('Scanner Dish');page.locator('#food-make-dish').click();page.locator('#recipe-favourite').check()
    page.locator('#recipe-item-search').fill('Apple');page.locator('#recipe-pick-list .food-result').filter(has_text='Apple').first.click()
    page.locator('#recipe-item-search').fill('Scanner Ingredient');page.locator('#recipe-pick-list .food-create-row').first.click()
    recipe_saved=start_scan(page);assert recipe_saved['draft']['recipe']['name']=='Scanner Dish' and len(recipe_saved['draft']['recipe']['components'])==1
    assert_clean(errors);page.close()
    page,errors=scan_page(recipe_saved,callback(recipe_saved),mode='checking-membership');notify(page,'connected')
    assert page.locator('#food-review').is_visible();field(page,'n-fibre').dblclick();field(page,'n-fibre').fill('1');page.locator('#food-approve').click()
    assert page.locator('#food-compose').is_visible() and page.locator('#recipe-name').input_value()=='Scanner Dish' and page.locator('#recipe-favourite').is_checked()
    assert page.locator('#recipe-lines .recipe-line').count()==2 and 'Scanner Ingredient' in page.locator('#recipe-lines').inner_text()
    assert not page.evaluate('window.__writes.record.length');assert_clean(errors);page.close();print('PASS scanner nested Dish draft and ingredient save route',flush=True)
    # Returning to a Water diary retains the originating metric and calendar day.
    page,errors=scan_page()
    page.evaluate("""()=>{const st=PieChartDB.state;const date=new Date();date.setDate(date.getDate()-3);st.weights=[{id:'history',date:date.toISOString().slice(0,10),kg:75}];st.graphRevision++;st.graphChange={all:true};window.dispatchEvent(new CustomEvent('piechart-db-state',{detail:st}));}""")
    page.wait_for_timeout(100) # allow the graph's scheduled reconciliation
    page.locator('.metric[data-key="water"]').dblclick()
    page.locator('#entry-day-prev').click()
    page.locator('#food-library-search').fill('Scanner Water');page.locator('#food-result-groups .food-create-row').first.click()
    field(page,'counts-as-water').check();field(page,'base-unit').select_option('mL')
    page.locator('.measure-name').fill('Bottle');page.locator('.food-serving-conversion input').dblclick();page.locator('.food-serving-conversion input').fill('850')
    water_saved=start_scan(page);assert water_saved['draft']['diaryKind']=='water' and water_saved['draft']['diaryDate']==water_saved['draft']['selectedDay'] and water_saved['draft']['selectedDay']
    assert_clean(errors);page.close()
    page,errors=scan_page(water_saved,callback(water_saved,status='cancel'),mode='checking-membership');notify(page,'connected')
    assert field(page,'counts-as-water').is_checked() and field(page,'base-unit').input_value()=='mL'
    assert page.locator('.food-serving-conversion span').inner_text()=='mL per Bottle' and page.locator('.food-serving-conversion input').input_value()=='850' and page.locator('.measure-grams').input_value()=='1'
    page.locator('#food-back').click();assert 'water' in page.locator('#entry-heading').inner_text().lower()
    assert page.locator('#food-library-search').input_value()=='Scanner Water' and page.locator('#diary-records').is_hidden()
    assert page.locator('#view-date-label').get_attribute('hidden') is None and page.locator('.screen').evaluate("el=>el.classList.contains('history-view')")
    page.locator('#food-library-search').fill('');page.locator('#food-library-search').blur()
    assert page.locator('#diary-records').is_visible()
    assert_clean(errors);page.close();print('PASS scanner Water diary origin, measures, water allocation and search',flush=True)
    browser.close()

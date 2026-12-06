const test=require('node:test');
const assert=require('node:assert/strict');
global.window={};require('../piechart-shared.js');
const {previousFoodServing}=window.PieChartShared;
const item={id:'water',type:'Food Item',baseUnit:'mL',measures:[{label:'bottle',amount:850}]};
const old={id:'1',itemId:'water',unit:'mL',quantity:350,createdAt:'2026-11-01T00:00:00Z'};
const recent={id:'2',itemId:'water',unit:'mL',measure:'bottle',quantity:0.5,createdAt:'2026-11-02T00:00:00Z',date:'2026-10-01'};
test('newest recording, not selected date, supplies unit and quantity',()=>{
 assert.deepEqual(previousFoodServing(item,[recent,old]),{unit:'measure:bottle',quantity:0.5});
 assert.deepEqual(previousFoodServing(item,[old]),{unit:'base',quantity:350});
});
test('different account histories and item IDs do not supply defaults',()=>{
 assert.equal(previousFoodServing(item,[]),null);
 assert.equal(previousFoodServing(item,[{...recent,itemId:'different'}]),null);
 assert.equal(previousFoodServing({...item,type:'Dish'},[recent]),null);
});
test('removed measure, changed base unit, or invalid quantity cannot be silently reinterpreted',()=>{
 assert.equal(previousFoodServing({...item,measures:[]},[recent,old]),null);
 assert.equal(previousFoodServing({...item,baseUnit:'g'},[recent]),null);
 assert.equal(previousFoodServing(item,[{...recent,quantity:0}]),null);
});
test('recipe yield divides a batch into named measures while preserving legacy recipes',()=>{
 const {servingAmount}=window.PieChartShared;
 const recipe={type:'Dish',recipeYield:{quantity:6,unit:'Muffin'},measures:[{label:'Muffin',amount:1},{label:'Pair',amount:2}]};
 assert.equal(servingAmount(recipe,1,'measure:Muffin',420),70);
 assert.equal(servingAmount(recipe,2,'measure:Pair',420),280);
 assert.equal(servingAmount(recipe,1,'whole',420),420);
 assert.equal(servingAmount({...recipe,recipeYield:undefined},1,'measure:Pair',420),2);
});
test('measured output supports gram and millilitre servings',()=>{
 const {servingAmount}=window.PieChartShared;
 for(const unit of ['g','mL']){
  const recipe={type:'Dish',recipeYield:{quantity:500,unit},measures:[{label:'Cup',amount:125}]};
  assert.equal(servingAmount(recipe,2,'measure:Cup',500),250);
  assert.equal(servingAmount(recipe,75,'base',500),75);
 }
});
test('serving scrub includes fractions, tenths and whole quantities',()=>{
 const {snapServingQuantity}=window.PieChartShared;
 for(const n of [.1,.2,1/4,.3,1/3,.4,1/2,.6,2/3,.7,3/4,.8,.9,1,2,3,4])assert.equal(snapServingQuantity(n),n);
 assert.equal(snapServingQuantity(2.4),2);
});

test('quantity picker includes exact ordered fraction and decimal labels with full numeric precision',()=>{
 const options=window.PieChartShared.servingQuantityOptions;
 assert.deepEqual(options.slice(0,18).map(x=>x.label),['1/4','1/3','1/2','2/3','3/4','0.1','0.2','0.3','0.4','0.5','0.6','0.7','0.8','0.9','1','2','3','4']);
 assert.equal(options[1].value,1/3);
 assert.equal(options[3].value,2/3);
 assert.equal(options[2].value,options[9].value);
 assert.equal(options.at(-1).value,100);
});

test('direct recording counts a resized saved serving proportionally, not as one',()=>{
 const {directServingQuantity,servingAmount}=window.PieChartShared;
 for(const [amount,count] of [[170,.2],[425,.5],[595,.7],[850,1],[1700,2]]){
  const draft={...item,measures:[{label:'bottle',amount}]};
  assert.equal(directServingQuantity(draft,item,'bottle'),count);
  assert.equal(servingAmount(draft,1,'measure:bottle'),amount);
 }
 assert.equal(directServingQuantity({...item,measures:[{label:'glass',amount:425}]},item,'glass'),1);
 assert.equal(directServingQuantity({...item,baseUnit:'g'},item,'bottle'),1);
 assert.equal(directServingQuantity(item,null,'bottle'),1);
 const recipe={id:'muffins',type:'Dish',recipeYield:{quantity:6,unit:'Muffin'},measures:[{label:'Each',amount:1}]};
 assert.equal(directServingQuantity({...recipe,measures:[{label:'Each',amount:.7}]},recipe,'Each'),.7);
});

test('recipe named yield and gram servings use distinct measurement bases',()=>{
 const {servingAmount,directServingQuantity}=window.PieChartShared;
 const recipe={id:'muffins',type:'Dish',recipeYield:{quantity:6,unit:'Muffin'},measures:[{label:'Each',amount:1,unit:'Muffin'},{label:'50g',amount:50,unit:'g'}]};
 assert.equal(servingAmount(recipe,1,'measure:Each',420),70);
 assert.equal(servingAmount(recipe,1,'measure:50g',420),50);
 assert.equal(servingAmount(recipe,2,'measure:50g',420),100);
 assert.equal(directServingQuantity({...recipe,measures:[{label:'Each',amount:.5,unit:'Muffin'}]},recipe,'Each'),.5);
});

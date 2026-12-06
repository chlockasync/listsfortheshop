/* PieChart v0.1.087 — shared, dependency-free date, nutrition and serving rules.
   Food Item editors, recipe ingredients and recorded servings must agree. */
(() => {
  'use strict';
  const round=(value,places=2)=>Number(Number(value).toFixed(places));
  const kcalToKj=value=>Number(value)*4.184;
  const kjToKcal=value=>Number(value)/4.184;
  const localDay=()=>{
    const now=new Date();
    return now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0');
  };
  const validDay=(date,maxDay=localDay())=>{
    if(typeof date!=='string'||!/^(\d{4})-(\d{2})-(\d{2})$/.test(date)||date>maxDay)return false;
    const stamp=Date.parse(date+'T00:00:00Z');
    return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===date;
  };
  const isWaterFood=item=>item?.type==='Food Item'&&
    String(item.name||'').trim().toLocaleLowerCase('en-NZ')==='water';
  const waterPercent=item=>Number.isFinite(item?.waterRemainderPercent)?
    Math.min(100,Math.max(0,item.waterRemainderPercent)):(isWaterFood(item)?100:0);
  const carbsIncludeFibre=item=>typeof item?.carbsIncludeFibre==='boolean'?
    item.carbsIncludeFibre:/^USDA\b/i.test(String(item?.source||''));
  const waterPer100=item=>{
    const values=item?.values||{};
    const amounts=['protein','fats','carbs','fibre'].map(k=>Number(values[k]));
    if(amounts.some(n=>!Number.isFinite(n)||n<0))return 0;
    const [protein,fats,carbs,fibre]=amounts;
    // NZ/AU available carbohydrates exclude fibre; USDA total carbohydrates include it.
    const remaining=Math.max(0,100-protein-fats-carbs-(carbsIncludeFibre(item)?0:fibre));
    // As in the existing product specification, one mL is approximately one g
    // for the water-contribution estimate; this is not a density measurement.
    return round(remaining*waterPercent(item)/100);
  };
  const servingAmount=(item,quantity,unit='base',recipeWeight=null,measureLabel='')=>{
    const n=Number(quantity);
    if(!Number.isFinite(n)||n<=0)return null;
    if(unit==='base')return n;
    if(unit==='whole'){
      if(!['Dish','Meal'].includes(item?.type)||!Number.isFinite(recipeWeight)||recipeWeight<=0)return null;
      return n*recipeWeight;
    }
    const label=unit.startsWith('measure:')?unit.slice('measure:'.length):
      unit==='measure'?String(measureLabel):null;
    if(label===null)return null;
    const measure=(item?.measures||[]).find(m=>m.label===label);
    if(!measure)return null;
    const amount=Number(measure.amount)*(item.recipeYield&&Number.isFinite(recipeWeight)&&measure.unit!=='g'?recipeWeight/Number(item.recipeYield.quantity):1);
    return Number.isFinite(amount)&&amount>0?n*amount:null;
  };
  // Direct recording uses the edited measure amount, but its count is relative
  // to the existing named serving when the measurement basis is unchanged.
  const directServingQuantity=(draft,original,label)=>{
    if(!original||draft.id!==original.id||draft.type!==original.type)return 1;
    const basis=item=>item.recipeYield?.unit||(item.baseUnit==='mL'?'mL':'g');
    if(basis(draft)!==basis(original))return 1;
    const draftMeasure=draft.measures?.find(m=>m.label===label),originalMeasure=original.measures?.find(m=>m.label===label);
    if((draftMeasure?.unit||basis(draft))!==(originalMeasure?.unit||basis(original)))return 1;
    const amount=Number(draft.measures?.find(m=>m.label===label)?.amount);
    const reference=Number(original.measures?.find(m=>m.label===label)?.amount);
    if(!Number.isFinite(amount)||amount<=0||!Number.isFinite(reference)||reference<=0)return 1;
    return amount/reference;
  };
  // Read only the current account's existing consumption records. The most
  // recently recorded serving wins, regardless of its selected diary date.
  const previousFoodServing=(item,entries)=>{
    if(!item?.id||item.type!=='Food Item')return null;
    const latest=entries.filter(e=>e.itemId===item.id).sort((a,b)=>
      String(b.createdAt||'').localeCompare(String(a.createdAt||''))||String(b.id||'').localeCompare(String(a.id||'')))[0];
    if(!latest||!Number.isFinite(latest.quantity)||latest.quantity<=0)return null;
    const base=item.baseUnit==='mL'?'mL':'g';
    if(latest.unit!==base)return null;
    const unit=latest.measure?'measure:'+latest.measure:'base';
    const amount=servingAmount(item,latest.quantity,unit);
    return Number.isFinite(amount)&&amount>0&&amount<=100000?{unit,quantity:latest.quantity}:null;
  };
  // Fractions and tenths share one monotonic scrub scale; equivalent
  // representations (1/2 and 0.5) are the same stored quantity.
  const servingQuantityOptions=Object.freeze([
    ...[['1/4',1/4],['1/3',1/3],['1/2',1/2],['2/3',2/3],['3/4',3/4]].map(([label,value])=>Object.freeze({label,value})),
    ...Array.from({length:9},(_,i)=>Object.freeze({label:((i+1)/10).toFixed(1),value:(i+1)/10})),
    ...Array.from({length:100},(_,i)=>Object.freeze({label:String(i+1),value:i+1}))
  ]);
  const servingSteps=[.1,.2,1/4,.3,1/3,.4,1/2,.6,2/3,.7,3/4,.8,.9,1];
  const snapServingQuantity=value=>{
    if(value>=1)return Math.round(value);
    return servingSteps.reduce((nearest,n)=>Math.abs(n-value)<Math.abs(nearest-value)?n:nearest);
  };
  window.PieChartShared=Object.freeze({
    snapServingQuantity,servingQuantityOptions,directServingQuantity,
    round,kcalToKj,kjToKcal,localDay,validDay,
    isWaterFood,waterPercent,carbsIncludeFibre,waterPer100,servingAmount,previousFoodServing
  });
})();

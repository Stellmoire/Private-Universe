export async function chooseHandset(page,label,value,scope=page){
  const group=scope.getByRole('group',{name:label,exact:true});
  if(await group.count()){
    const radio=typeof value==='object'?group.getByRole('radio',{name:value.label,exact:true}):group.locator('input[type=radio][value='+JSON.stringify(String(value))+']');
    await radio.check();return;
  }
  await scope.getByRole('button',{name:label,exact:true}).click();
  const options=page.locator('dialog.handset-picker[open] .handset-picker-option');
  const choice=typeof value==='object'?options.filter({hasText:value.label}):options.and(page.locator('[data-value='+JSON.stringify(String(value))+']'));
  await choice.click();
}
export async function enterHandsetDate(page,label,value,scope=page){
  await scope.getByRole('button',{name:label,exact:true}).click();
  const picker=page.locator('dialog.handset-picker[open]');
  await picker.getByLabel(/Дата \(|Date \(/).fill(value.slice(0,10));
  if(value.includes('T'))await picker.getByLabel(/Время \(|Time \(/).fill(value.slice(11));
  await picker.getByRole('button',{name:/^(Применить|Apply)$/}).click();
}

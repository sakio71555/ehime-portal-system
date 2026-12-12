import React from 'react';
import { Link } from 'react-router-dom';
import { getApplicationStatus, isItemOpen } from './portalHelpers';
import { audience, matchesCity } from './landingSelection';
import { cityLinks } from './directory';
import SubsidyCard from './SubsidyCard';

const cityResources = {
  imabari: ['給付金など支援情報', 'bosai/kyufu/'],
  matsuyama: ['令和8年度の補助金・助成金・給付金', 'shisei/koho/khm/khm/R8hojyo.html'],
  uwajima: ['地域とつながる商品券（第9弾）の事業概要', 'soshiki/22/premium9-main.html'],
};

function OfficeLink({ city }) {
  const resource = cityResources[city.slug];
  return resource && <a href={city.official + resource[1]}>{city.label}：{resource[0]}</a>;
}

export function AudienceLinks() {
  return <nav className="support-links" aria-label="対象者別の支援制度">
    <div><strong>個人・ご家庭</strong>
      <Link to="/purpose/benefits">給付金・商品券</Link>
      <Link to="/purpose/childcare">子育て・出産</Link>
      <Link to="/purpose/housing">住まい・移住</Link>
    </div>
    <div><strong>事業者・個人事業主</strong>
      <Link to="/purpose/startup">創業・起業</Link>
      <Link to="/feature/energy-equipment">設備投資</Link>
      <Link to="/feature/sales-channel">販路開拓</Link>
    </div>
  </nav>;
}

export function SupportMatches({ rows, area }) {
  const open = rows.filter(isItemOpen);
  const groups = area ? [['personal','個人・世帯向け'], ['business','事業者向け'], ['other','対象区分を要確認']] : [['all','受付中の制度']];
  const uncertain = rows.filter(row => !isItemOpen(row) && getApplicationStatus(row) !== '受付終了');
  const ended = rows.filter(row => getApplicationStatus(row) === '受付終了');
  return <>
    {area && <aside className="support-office">
      <strong>{area.region}で申請する前に</strong>
      <p>{area.guide}</p>
      <OfficeLink city={area} />
      <a href={area.official}>{area.region}公式サイトで最新の案内を見る</a>
    </aside>}
    {groups.map(([key, title]) => {
      const list = key === 'all' ? open : open.filter(row => audience(row) === key);
      if (!list.length && key === 'other') return null;
      return <section key={key} className="support-results">
        <h2>{title} <small>{area ? '受付中 ' : ''}{list.length}件</small></h2>
        {list.length ? <div className="card-grid">
          {list.slice(0, 12).map(item => <SubsidyCard key={item.id} item={item} />)}
        </div> : <p>現在、受付中と確認できる掲載制度はありません。</p>}
        {list.length > 12 && <details><summary>ほかの受付中の制度（{list.length - 12}件）</summary>
          <ResultList rows={list.slice(12)} /></details>}
      </section>;
    })}
    {uncertain.length > 0 && <section className="support-results">
      <h2>受付時期の確認が必要な制度・予告</h2>
      <ResultList rows={uncertain.slice(0, 5)} />
      {uncertain.length > 5 && <details><summary>残り{uncertain.length-5}件</summary><ResultList rows={uncertain.slice(5)} /></details>}
    </section>}
    {ended.length > 0 && <details className="support-results">
      <summary>受付終了の制度（{ended.length}件）</summary><ResultList rows={ended} />
    </details>}
  </>;
}

function ResultList({ rows }) {
  return <ul className="support-list">{rows.map(item =>
    <li key={item.id}><span>{getApplicationStatus(item)}</span><Link to={'/subsidy/'+item.id}>{item.title}</Link></li>
  )}</ul>;
}

export function PriorityOffices() {
  return <aside className="support-office"><strong>市の公式案内（終了分を含む）</strong>
    {cityLinks.filter(city => cityResources[city.slug]).map(city => <OfficeLink key={city.slug} city={city} />)}
    <a href="#cities">県内20市町から探す</a>
  </aside>;
}

export function CityDirectory({ items }) {
  return <section className="support-results">
    <h2 id="cities">お住まいの市町で探す</h2>
    <p>件数は当サイトで受付中の給付金等です。0件でも、市町が別の支援を案内している場合があります。</p>
    <div className="support-cities">{cityLinks.map(city => {
      const count = items.filter(row => matchesCity(row, city.label) && isItemOpen(row)).length;
      return <Link key={city.slug} to={city.to}>{city.label}<small>受付中 {count}件</small></Link>;
    })}</div>
  </section>;
}
